"""CLI regression tests for the synthetic graduation CSV generator."""

import csv
import io
import json
import random
import subprocess
import sys
import tempfile
import unittest
from pathlib import Path
from unittest.mock import Mock

import yaml

from scripts import generate_batch_csv as generator
from scripts.generate_batch_csv import CourseSequence, honours_for_gpa

ROOT = Path(__file__).resolve().parent.parent
GENERATOR = ROOT / "scripts/generate_batch_csv.py"
COURSES = "papers.transcript.courses"
POINTS = {"A+": 4, "A": 4, "B+": 3.5, "B": 3, "C+": 2.5, "C": 2, "D+": 1.5}


def generate(*args):
    return subprocess.run(
        [sys.executable, str(GENERATOR), *args], check=False, cwd=ROOT, capture_output=True,
    )


def parse_csv(data):
    return list(csv.DictReader(io.StringIO(data.decode("utf-8"), newline="")))


def course_properties(schema):
    claims = schema["claims"]
    return claims["papers"]["properties"]["transcript"]["properties"]["courses"]["items"]["properties"]


class TranscriptGeneratorTest(unittest.TestCase):
    def records(self, *args):
        result = generate(*args)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        return parse_csv(result.stdout)

    def test_explicit_lengths_and_consistent_totals(self):
        for size in (1, 47, 60):
            with self.subTest(size=size):
                rows = self.records(
                    "--courses-per-student", str(size), "--fixed-course-count", "--count", "4", "--seed", "42", "--year", "2030",
                )
                self.assertEqual(len(rows), 4)
                self.assertEqual(len({row["studentId"] for row in rows}), 4)
                sequences, grades = [], []
                for row in rows:
                    self.assertEqual(row["papers.diploma.graduationDate"], "2030-06-30")
                    courses = json.loads(row[COURSES])
                    self.assertEqual(len(courses), size)
                    self.assertEqual(len({course["code"] for course in courses}), size)
                    self.assertTrue(all(type(c["credits"]) is int and c["credits"] > 0 for c in courses))
                    self.assertTrue(all(60 <= c["grade"] <= 100 for c in courses))
                    credits = sum(c["credits"] for c in courses)
                    gpa = round(sum(c["credits"] * POINTS[c["letterGrade"]] for c in courses) / credits, 2)
                    self.assertEqual(int(row["papers.transcript.totalCredits"]), credits)
                    self.assertEqual(float(row["papers.transcript.cumulativeGPA"]), gpa)
                    sequences.append([(c["code"], c["title"], c["credits"]) for c in courses])
                    grades.append(tuple(c["grade"] for c in courses))
                self.assertTrue(all(seq == sequences[0] for seq in sequences))
                self.assertGreater(len(set(grades)), 1)
                if size > 1:
                    self.assertGreater(len({len(title) for _, title, _ in sequences[0]}), 1)

    def test_seed_repeats_complete_output_in_both_modes(self):
        # v2 includes generic numeric fields in addition to its structured course scores.
        for mode in ((), ("--fixed-course-count",)):
            with self.subTest(mode=mode):
                args = ("--schema", "schemas/graduation-record.v2.yaml", "--count", "3", "--year", "2031", *mode)
                first = generate(*args, "--seed", "42")
                self.assertEqual(first.returncode, 0, first.stderr.decode())
                self.assertEqual(first.stdout, generate(*args, "--seed", "42").stdout)
                self.assertNotEqual(first.stdout, generate(*args, "--seed", "43").stdout)

    def test_v2_course_properties_and_grade_scales(self):
        path = ROOT / "schemas/graduation-record.v2.yaml"
        props = course_properties(yaml.safe_load(path.read_text()))
        row, = self.records("--schema", str(path), "--fixed-course-count", "--count", "1", "--seed", "42")
        courses = json.loads(row[COURSES])
        self.assertEqual(len(courses), 47)
        for course in courses:
            self.assertEqual(course.keys(), props.keys())
            self.assertEqual(course["gradeIn4.0"], POINTS[course["letterGrade"]])
            self.assertEqual(course["gradeIn10.0"], round(course["gradeIn100.0"] / 10, 2))
        credits = sum(c["credits"] for c in courses)
        self.assertEqual(int(row["papers.transcript.totalCredits"]), credits)
        self.assertEqual(float(row["papers.transcript.cumulativeGPA"]),
                         round(sum(c["gradeIn4.0"] * c["credits"] for c in courses) / credits, 2))

    def test_invalid_course_counts_do_not_create_or_overwrite_output(self):
        with tempfile.TemporaryDirectory() as directory:
            out = Path(directory) / "records.csv"
            invalid_args = [("--courses-per-student", size) for size in ("0", "-1", "1.5")]
            invalid_args += [("--count", size) for size in ("0", "-1")]
            for args in invalid_args:
                for exists in (False, True):
                    with self.subTest(args=args, exists=exists):
                        out.unlink(missing_ok=True)
                        if exists:
                            out.write_bytes(b"keep this file")
                        result = generate(*args, "--output", str(out))
                        self.assertNotEqual(result.returncode, 0)
                        self.assertIn(b"positive integer", result.stderr)
                        if exists:
                            self.assertEqual(out.read_bytes(), b"keep this file")
                        else:
                            self.assertFalse(out.exists())

    def test_missing_or_incompatible_course_array_rejected_before_writing(self):
        with tempfile.TemporaryDirectory() as directory:
            path = Path(directory) / "schema.yaml"
            out = Path(directory) / "records.csv"
            for claim in (None, {"type": "array", "items": {"type": "string"}},
                          {"type": "array", "items": {"type": "object", "properties": {"code": {"type": "number"}}}}):
                with self.subTest(claim=claim):
                    properties = {} if claim is None else {"courses": claim}
                    schema = {"claims": {"papers": {"type": "object", "properties": {
                        "transcript": {"type": "object", "properties": properties},
                    }}}}
                    path.write_text(yaml.safe_dump(schema))
                    result = generate("--schema", str(path), "--output", str(out))
                    self.assertNotEqual(result.returncode, 0)
                    self.assertIn(COURSES.encode(), result.stderr)
                    self.assertFalse(out.exists())

    def test_honours_thresholds_include_the_boundary(self):
        for gpa, expected in (
            (3.75, "First Class Honours"), (3.74, "Second Class Honours"),
            (3.50, "Second Class Honours"), (3.49, ""),
        ):
            with self.subTest(gpa=gpa):
                self.assertEqual(honours_for_gpa(gpa), expected)

    def test_default_cohort_has_one_to_three_first_class_students_per_full_block(self):
        args = ("--fixed-course-count", "--count", "1000", "--seed", "42")
        result = generate(*args)
        self.assertEqual(result.returncode, 0, result.stderr.decode())
        self.assertEqual(result.stdout, generate(*args).stdout)
        rows = parse_csv(result.stdout)
        self.assertEqual(len(rows), 1000)
        for start in range(0, len(rows), 100):
            first_class_count = 0
            for row in rows[start:start + 100]:
                courses = json.loads(row[COURSES])
                credits = sum(c["credits"] for c in courses)
                expected_gpa = round(sum(c["credits"] * POINTS[c["letterGrade"]] for c in courses) / credits, 2)
                self.assertEqual(float(row["papers.transcript.cumulativeGPA"]), expected_gpa)
                self.assertEqual(row["papers.diploma.honours"], honours_for_gpa(expected_gpa))
                first_class_count += expected_gpa >= 3.75
            self.assertIn(first_class_count, (1, 2, 3))

    def test_cohort_thresholds_and_partial_block_sampling(self):
        rng = Mock(spec=random.Random)
        rng.random.side_effect = [0.59, 0.60, 0.89, 0.90, 0.99]
        rng.sample.side_effect = [[0], [2, 70], [10, 11], [5, 6, 7], [0, 5, 99]]
        positions = generator.choose_first_class_positions(403, rng)
        self.assertEqual(positions, {0, 102, 170, 210, 211, 305, 306, 307, 400})
        self.assertEqual([call.args for call in rng.sample.call_args_list], [
            (range(100), 1), (range(100), 2), (range(100), 2), (range(100), 3), (range(100), 3),
        ])

    def test_unlucky_grade_draws_still_produce_the_target_gpa_band(self):
        for first_class, score in ((True, 60), (False, 100)):
            with self.subTest(first_class=first_class):
                rng = Mock(spec=random.Random)
                rng.gauss.return_value = score
                grades, gpa = generator.generate_transcript_grades([("SYN0001", "Systems Studio", 3)], rng, first_class=first_class)
                self.assertEqual(gpa >= 3.75, first_class)
                self.assertEqual(gpa, POINTS[generator.grade_to_letter(grades[0])])
                self.assertLess(rng.gauss.call_count, 20)

    def test_honours_column_agrees_with_the_reported_gpa(self):
        rows = self.records("--fixed-course-count", "--courses-per-student", "2", "--count", "100", "--seed", "42")
        labels = set()
        for row in rows:
            gpa = float(row["papers.transcript.cumulativeGPA"])
            expected = "First Class Honours" if gpa >= 3.75 else "Second Class Honours" if gpa >= 3.50 else ""
            self.assertEqual(row["papers.diploma.honours"], expected, f"GPA: {gpa}")
            labels.add(expected)
        self.assertEqual(labels, {"First Class Honours", "Second Class Honours", ""})

    def test_default_varies_within_three_of_47_and_keeps_transcript_totals_consistent(self):
        rows = self.records("--count", "30", "--seed", "42")
        lengths = set()
        for row in rows:
            courses = json.loads(row[COURSES])
            lengths.add(len(courses))
            credits = sum(c["credits"] for c in courses)
            self.assertEqual(int(row["papers.transcript.totalCredits"]), credits)
            expected_gpa = round(sum(c["credits"] * POINTS[c["letterGrade"]] for c in courses) / credits, 2)
            self.assertEqual(float(row["papers.transcript.cumulativeGPA"]), expected_gpa)
        self.assertGreater(len(lengths), 1)
        self.assertTrue(lengths <= set(range(44, 51)))

    def test_program_offset_is_reused_and_student_draws_have_a_separate_threshold(self):
        rng = Mock(spec=random.Random)
        # Program A rolls 0.10 (nonzero); its students roll 0.79 (zero)
        # and 0.80 (nonzero). Program B rolls 0.09 (zero).
        rng.random.side_effect = [0.10, 0.79, 0.80, 0.09, 0.79]
        rng.choice.side_effect = [-2, 1]
        sequence = CourseSequence(47, rng)
        self.assertEqual([len(sequence.for_student(p)) for p in ("A", "A", "B")], [45, 46, 47])
        self.assertEqual(rng.random.call_count, 5)
        self.assertEqual(rng.choice.call_count, 2)
        for call in rng.choice.call_args_list:
            self.assertCountEqual(call.args[0], (-3, -2, -1, 1, 2, 3))

    def test_combined_offsets_cannot_exceed_bounds(self):
        rng = Mock(spec=random.Random)
        rng.random.return_value = 0.99
        rng.choice.side_effect = [3, 3, -3, -3, -3, -3]
        self.assertEqual(len(CourseSequence(47, rng).for_student("A")), 50)
        self.assertEqual(len(CourseSequence(47, rng).for_student("A")), 44)
        self.assertEqual(len(CourseSequence(1, rng).for_student("A")), 1)

    def test_fixed_default_is_exact_and_does_not_draw_offsets(self):
        rng = Mock(spec=random.Random)
        self.assertEqual(len(CourseSequence(47, rng, fixed=True).for_student("A")), 47)
        rng.random.assert_not_called()
        rng.choice.assert_not_called()
        rows = self.records("--count", "10", "--seed", "42", "--fixed-course-count")
        self.assertEqual([len(json.loads(row[COURSES])) for row in rows], [47] * 10)


if __name__ == "__main__":
    unittest.main()
