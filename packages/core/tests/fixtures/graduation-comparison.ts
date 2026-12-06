import { join } from "node:path";

export const GRADUATION_PROFILES = [
  {
    name: "v1",
    schemaPath: join(import.meta.dir, "../../../../schemas/graduation-record.v1.yaml"),
    vctPath: "/types/graduation-record/v1",
    configurationId: "graduation_record_sd_jwt_vc",
    diplomaFieldSd: "always_disclosed",
    metadataSd: "never",
  },
  {
    name: "diploma-selective",
    schemaPath: join(import.meta.dir, "../../../../schemas/graduation-record.diploma-selective.yaml"),
    vctPath: "/types/graduation-record-diploma-selective/v1",
    configurationId: "graduation_record_diploma_selective_sd_jwt_vc",
    diplomaFieldSd: "selectively_disclosable",
    metadataSd: "always",
  },
] as const;

export const DIPLOMA_COMPARISON_FIELDS = ["degreeName", "graduationDate"] as const;

export const GRADUATION_REQUESTS = [
  { name: "major only", section: "diploma", fields: ["major"] },
  { name: "major, title, and date", section: "diploma", fields: ["major", ...DIPLOMA_COMPARISON_FIELDS] },
  { name: "GPA only", section: "transcript", fields: ["cumulativeGPA"] },
] as const;
