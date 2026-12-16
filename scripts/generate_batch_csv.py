#!/usr/bin/env python3
r"""Generate fictional graduation records as schema-derived CSV with JSON courses.

Usage:
    python scripts/generate_batch_csv.py --count 10 --output demo.csv
    python scripts/generate_batch_csv.py --courses-per-student 47 --fixed-course-count \
        --seed 42 --count 100 --output synthetic-47-courses.csv
"""

import argparse
import csv
import json
import random
import sys
from pathlib import Path

import yaml

PROGRAMS = [
    {
        "degreeName": "Bachelor of Science in Computer Science",
        "degreeType": "Bachelor of Science",
        "programName": "Computer Science and Engineering",
        "major": "Computer Science",
        "minors": ["Data Science", "Artificial Intelligence", "Information Security", ""],
    },
    {
        "degreeName": "Bachelor of Science in Electrical Engineering",
        "degreeType": "Bachelor of Science",
        "programName": "Electrical and Electronics Engineering",
        "major": "Electrical Engineering",
        "minors": ["Telecommunications", "Embedded Systems", "Renewable Energy", ""],
    },
    {
        "degreeName": "Bachelor of Business Administration in Finance",
        "degreeType": "Bachelor of Business Administration",
        "programName": "School of Business",
        "major": "Finance and Banking",
        "minors": ["International Business", "Financial Analytics", "Economics", ""],
    },
    {
        "degreeName": "Bachelor of Science in Data Science",
        "degreeType": "Bachelor of Science",
        "programName": "School of Computing",
        "major": "Data Science",
        "minors": ["Computational Statistics", "Business Intelligence", "Artificial Intelligence", ""],
    },
]

FIRST_NAMES = [
    "Van", "Thi", "Hoang", "Minh", "Quoc", "Thanh", "Duc", "Phuong", "Gia", "Bao",
    "Hai", "Ngoc", "Tuan", "Anh", "Hung", "Khoa", "Trang", "Linh", "Dung", "Huong",
]
LAST_NAMES = [
    "Nguyen", "Tran", "Le", "Pham", "Hoang", "Huynh", "Phan", "Vu", "Vo", "Dang",
    "Bui", "Do", "Ho", "Ngo", "Duong", "Ly", "Mai", "Ha", "Trinh", "Dinh",
]

TRANSCRIPT_COURSES_COLUMN = "papers.transcript.courses"
DEFAULT_COURSE_COUNT = 47
FIRST_CLASS_GPA = 3.75
FIRST_CLASS_BLOCK_SIZE = 100
MAX_TRANSCRIPT_ATTEMPTS = 8
A_GRADE_MIN_SCORE = 85.0
MAX_COURSE_ADJUSTMENT = 3
NONZERO_OFFSETS = (-3, -2, -1, 1, 2, 3)
PROGRAM_ZERO_CHANCE = 0.10
STUDENT_ZERO_CHANCE = 0.80
SYNTHETIC_COURSE_TITLES = (
    "Applied Modeling",
    "Design Methods for Information Systems",
    "Technical Communication Workshop",
    "Principles of Quantitative Analysis and Visualization",
    "Systems Studio",
)
Course = tuple[str, str, int]


class CourseSequence:
    """Keep one course sequence and one offset per program for the whole batch."""

    def __init__(self, nominal_count: int, rng: random.Random, *, fixed: bool = False):
        self.nominal_count = nominal_count
        self.rng = rng
        self.fixed = fixed
        self.program_offsets: dict[str, int] = {}
        capacity = nominal_count if fixed else nominal_count + MAX_COURSE_ADJUSTMENT
        self.courses: list[Course] = [
            (f"SYN{i + 1:04d}", f"{SYNTHETIC_COURSE_TITLES[i % len(SYNTHETIC_COURSE_TITLES)]} {i + 1}", 2 + i % 3)
            for i in range(capacity)
        ]

    def draw_offset(self, zero_chance: float) -> int:
        return 0 if self.rng.random() < zero_chance else self.rng.choice(NONZERO_OFFSETS)

    def for_student(self, program: str) -> list[Course]:
        if self.fixed:
            return self.courses
        if program not in self.program_offsets:
            self.program_offsets[program] = self.draw_offset(PROGRAM_ZERO_CHANCE)
        offset = self.program_offsets[program] + self.draw_offset(STUDENT_ZERO_CHANCE)
        bounded_offset = max(-MAX_COURSE_ADJUSTMENT, min(MAX_COURSE_ADJUSTMENT, offset))
        return self.courses[:max(1, self.nominal_count + bounded_offset)]


def grade_to_letter(score: float) -> str:
    """Convert a 0–100 score into a letter grade."""
    for minimum, letter in ((90, "A+"), (A_GRADE_MIN_SCORE, "A"), (80, "B+"), (75, "B"), (70, "C+"), (65, "C"), (60, "D+"), (50, "D")):
        if score >= minimum:
            return letter
    return "F"


def letter_to_gpa_points(letter: str) -> float:
    """Convert a letter grade into 4.0-scale grade points."""
    return {"A+": 4.0, "A": 4.0, "B+": 3.5, "B": 3.0, "C+": 2.5, "C": 2.0, "D+": 1.5, "D": 1.0}.get(letter, 0.0)


def honours_for_gpa(gpa: float) -> str:
    """Assign fictional honours based on the rounded GPA reported in the CSV."""
    if gpa >= FIRST_CLASS_GPA:
        return "First Class Honours"
    if gpa >= 3.50:
        return "Second Class Honours"
    return ""


def choose_first_class_positions(count: int, rng: random.Random) -> set[int]:
    """Select one to three rows per full block, treating a partial block as a prefix."""
    positions = set()
    for start in range(0, count, FIRST_CLASS_BLOCK_SIZE):
        draw = rng.random()
        target = 1 if draw < 0.60 else 2 if draw < 0.90 else 3
        positions.update(
            start + position for position in rng.sample(range(FIRST_CLASS_BLOCK_SIZE), target)
            if start + position < count
        )
    return positions


def generate_transcript_grades(
    courses: list[Course], rng: random.Random, *, first_class: bool,
) -> tuple[list[float], float]:
    """Generate course scores and a weighted GPA in the selected synthetic grade band."""
    credits = [course[2] for course in courses]
    total_credits = sum(credits)
    mean, spread = (90.0, 6.0) if first_class else (82.0, 7.5)

    def weighted_gpa(scores: list[float]) -> float:
        points = sum(
            credit * letter_to_gpa_points(grade_to_letter(score))
            for score, credit in zip(scores, credits, strict=True)
        )
        return round(points / total_credits, 2)

    def draw_scores() -> list[float]:
        return [round(min(100.0, max(60.0, rng.gauss(mean, spread))), 1) for _ in courses]

    scores = draw_scores()
    gpa = weighted_gpa(scores)
    for _ in range(1, MAX_TRANSCRIPT_ATTEMPTS):
        if (gpa >= FIRST_CLASS_GPA) == first_class:
            return scores, gpa
        scores = draw_scores()
        gpa = weighted_gpa(scores)
    if (gpa >= FIRST_CLASS_GPA) == first_class:
        return scores, gpa

    # If the draws miss the band, all A-or-better scores give a GPA of 4.0;
    # scores strictly below A top out at 3.5. Keep any scores already in range.
    if first_class:
        scores = [max(score, A_GRADE_MIN_SCORE) for score in scores]
    else:
        scores = [min(score, A_GRADE_MIN_SCORE - 0.1) for score in scores]
    return scores, weighted_gpa(scores)


class StudentAcademicContext:
    """Hold generated academic data for a single student."""

    def __init__(self, index: int, cohort_year: int, course_sequence: CourseSequence, *, first_class: bool):
        rng = course_sequence.rng
        self.rng = rng
        self.program = rng.choice(PROGRAMS)
        self.full_name = f"{rng.choice(LAST_NAMES)} {rng.choice(FIRST_NAMES)} {rng.choice(FIRST_NAMES)}"
        self.student_id = f"SYN-{cohort_year}-{index + 1:05d}"
        birth_year = cohort_year - rng.randint(21, 25)
        self.dob = f"{birth_year}-{rng.randint(1, 12):02d}-{rng.randint(1, 28):02d}"
        self.national_id = f"079{birth_year % 100:02d}{rng.randint(1000000, 9999999):07d}"
        self.minor = rng.choice(self.program["minors"])
        self.grad_date = f"{cohort_year}-06-30"
        self.transcript_id = f"TR-{cohort_year}-{index + 1001:05d}"

        courses = course_sequence.for_student(self.program["programName"])
        scores, self.cumulative_gpa = generate_transcript_grades(courses, rng, first_class=first_class)
        self.total_credits = sum(course[2] for course in courses)
        self.courses_data: list[dict[str, str | int | float]] = []
        for (code, title, credits), score in zip(courses, scores, strict=True):
            letter = grade_to_letter(score)
            self.courses_data.append({
                "code": code,
                "title": title,
                "credits": credits,
                "grade": score,
                "lettergrade": letter,
                "gradein4.0": letter_to_gpa_points(letter),
                "gradein10.0": round(score / 10, 2),
                "gradein100.0": score,
            })
        self.honours = honours_for_gpa(self.cumulative_gpa)


def load_schema(schema_input: str) -> dict:
    """Load the schema from the working directory or project root."""
    path = Path(schema_input)
    if not path.is_file():
        candidate = Path(__file__).resolve().parent.parent / schema_input
        if not candidate.is_file():
            raise FileNotFoundError(f"Credential schema file not found at '{schema_input}' or '{candidate}'")
        path = candidate

    schema = yaml.safe_load(path.read_text(encoding="utf-8"))
    if not isinstance(schema, dict) or not isinstance(schema.get("claims"), dict):
        raise TypeError(f"Schema at '{path}' is invalid: expected a top-level 'claims' mapping")
    return schema


def extract_schema_columns(claims: dict, prefix: str = "") -> list[tuple[str, dict]]:
    """Collect dot-notation headers in schema declaration order."""
    columns: list[tuple[str, dict]] = []
    for name, definition in claims.items():
        field_path = f"{prefix}.{name}" if prefix else name
        claim = definition if isinstance(definition, dict) else {}
        props = claim.get("properties")
        if claim.get("type") == "object" and isinstance(props, dict):
            columns.extend(extract_schema_columns(props, prefix=field_path))
        else:
            columns.append((field_path, claim))
    return columns


def validate_course_column(columns: list[tuple[str, dict]]) -> None:
    """Reject incompatible course arrays before opening the output."""
    claim = dict(columns).get(TRANSCRIPT_COURSES_COLUMN, {})
    items = claim.get("items")
    props = items.get("properties") if isinstance(items, dict) else None
    if (
        claim.get("type") != "array" or not isinstance(items, dict)
        or items.get("type") != "object" or not isinstance(props, dict) or not props
    ):
        raise ValueError(f"{TRANSCRIPT_COURSES_COLUMN} must be an array of objects with declared properties")

    known_types = {
        "code": "string", "title": "string", "letter": "string", "lettergrade": "string",
        "credits": "number", "grade": "number", "gradein4.0": "number",
        "gradein10.0": "number", "gradein100.0": "number",
    }
    for name, definition in props.items():
        prop_type = definition.get("type") if isinstance(definition, dict) else None
        expected = known_types.get(name.lower()) if isinstance(name, str) else None
        if (
            not isinstance(name, str) or prop_type not in ("string", "number", "boolean")
            or (expected is not None and prop_type != expected)
        ):
            raise ValueError(f"{TRANSCRIPT_COURSES_COLUMN} has incompatible course item property {name!r}")


def resolve_claim_value(col_path: str, claim_def: dict, ctx: StudentAcademicContext) -> str | int | float | bool:
    """Resolve a schema column without adding undeclared course properties."""
    leaf_name = col_path.split(".")[-1].lower()
    if claim_def.get("type") == "array":
        if col_path != TRANSCRIPT_COURSES_COLUMN:
            return "[]"
        props = claim_def["items"]["properties"]
        projected = []
        for course in ctx.courses_data:
            item = {}
            for name, definition in props.items():
                key = "lettergrade" if name.lower() == "letter" else name.lower()
                item[name] = course[key] if key in course else generate_generic_value(name, definition, ctx)
            projected.append(item)
        return json.dumps(projected)

    field_mappings = {
        "studentid": ctx.student_id,
        "id": ctx.student_id,
        "fullname": ctx.full_name,
        "name": ctx.full_name,
        "dateofbirth": ctx.dob,
        "birthdate": ctx.dob,
        "dob": ctx.dob,
        "nationalid": ctx.national_id,
        "citizenid": ctx.national_id,
        "degreename": ctx.program["degreeName"],
        "degreetype": ctx.program["degreeType"],
        "programname": ctx.program["programName"],
        "major": ctx.program["major"],
        "minor": ctx.minor,
        "graduationdate": ctx.grad_date,
        "graddate": ctx.grad_date,
        "honours": ctx.honours,
        "honor": ctx.honours,
        "transcriptid": ctx.transcript_id,
        "cumulativegpa": ctx.cumulative_gpa,
        "gpa": ctx.cumulative_gpa,
        "totalcredits": ctx.total_credits,
        "credits": ctx.total_credits,
    }
    if leaf_name in field_mappings:
        return field_mappings[leaf_name]
    return generate_generic_value(col_path, claim_def, ctx)


def generate_generic_value(field_name: str, claim_def: dict, ctx: StudentAcademicContext) -> str | int | float | bool:
    """Generate primitive fixture values for unmapped properties."""
    claim_type = claim_def.get("type", "string")
    fmt = claim_def.get("format")
    if claim_type == "string":
        if fmt == "date":
            return ctx.grad_date
        if fmt == "email":
            return f"{ctx.student_id.lower()}@student.university.edu"
        if fmt == "uri":
            return f"https://credentials.university.edu/verify/{ctx.student_id}"
        return f"Val-{field_name.split('.')[-1]}"
    if claim_type == "number":
        return ctx.rng.randint(30, 100)
    if claim_type == "boolean":
        return True
    return ""


def positive_integer(value: str) -> int:
    try:
        number = int(value)
    except ValueError:
        number = 0
    if number < 1:
        raise argparse.ArgumentTypeError("expected a positive integer")
    return number


def write_records(out_file, columns: list[tuple[str, dict]], count: int, cohort_year: int, course_sequence: CourseSequence) -> None:
    """Write a header and the requested number of student rows."""
    writer = csv.DictWriter(out_file, fieldnames=[col for col, _ in columns], quoting=csv.QUOTE_MINIMAL)
    first_class_positions = choose_first_class_positions(count, course_sequence.rng)
    writer.writeheader()
    for i in range(count):
        ctx = StudentAcademicContext(i, cohort_year, course_sequence, first_class=i in first_class_positions)
        writer.writerow({col: resolve_claim_value(col, definition, ctx) for col, definition in columns})


def main() -> None:
    parser = argparse.ArgumentParser(
        description="Generate fictional graduation records CSV from a credential schema.",
        epilog="Each synthetic block of 100 has 1, 2, or 3 First Class results (60%, 30%, or 10% chance). "
        "A partial block keeps only the selected rows that fit. Honours are derived from weighted GPA.",
    )
    parser.add_argument("--schema", "-s", default="schemas/graduation-record.v1.yaml", help="Path to schema YAML (default: %(default)s).")
    parser.add_argument("--count", "-n", type=positive_integer, default=10, help="Number of students (default: %(default)s).")
    parser.add_argument("--output", "-o", help="Output CSV file path (default: stdout).")
    parser.add_argument("--year", "-y", type=int, default=2026, help="Graduation cohort year (default: %(default)s).")
    parser.add_argument(
        "--courses-per-student", type=positive_integer, default=DEFAULT_COURSE_COUNT,
        help="Nominal course count (default: %(default)s). Typically varies by program and student, within ±3 and at least 1.",
    )
    parser.add_argument("--fixed-course-count", action="store_true", help="Disable both program and student offsets for an exact course count.")
    parser.add_argument("--seed", type=int, help="Seed the generator for repeatable CSV with the same inputs.")
    args = parser.parse_args()

    try:
        schema = load_schema(args.schema)
        columns = extract_schema_columns(schema["claims"])
        validate_course_column(columns)
    except (OSError, yaml.YAMLError, ValueError, KeyError, TypeError) as err:
        parser.exit(1, f"Error loading schema: {err}\n")

    sequence = CourseSequence(args.courses_per_student, random.Random(args.seed), fixed=args.fixed_course_count)
    if args.output:
        try:
            with open(args.output, "w", newline="", encoding="utf-8") as out_file:
                write_records(out_file, columns, args.count, args.year, sequence)
        except OSError as err:
            parser.exit(1, f"Error writing CSV: {err}\n")
        print(f"Generated {args.count} records conforming to '{args.schema}' in '{args.output}'.", file=sys.stderr)
    else:
        write_records(sys.stdout, columns, args.count, args.year, sequence)


if __name__ == "__main__":
    main()
