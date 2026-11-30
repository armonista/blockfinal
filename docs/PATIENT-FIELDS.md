# Additional hospital patient fields

Hospital credential form includes optional Sex, Region, Citizenship, HbA1c (%), BMI (kg/m²), and two checkboxes: Pregnant and Cancer. Unchecked means `false` (not selected); it should not be taken as clinically verified absence of the condition.

These attributes are signed into the patient-held credential and displayed in the patient portal. They are not added to the central SQLite credential registry, trial conditions, zero-knowledge circuit, or trial matching logic. Existing older signed credentials continue to verify.

SQLite is automatically stored in `server/data/blindmatch.sqlite` inside the project directory; no external database folder or database server is required. The file is created at startup. Back up `server/data` before replacing the project.
