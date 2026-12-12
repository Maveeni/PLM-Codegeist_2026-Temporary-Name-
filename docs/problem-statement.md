# Problem Statement — MedTriage Ops (Multi-DNA & Clinical Lab Triage Hub)

## The Problem
Diagnostic laboratories, clinical genomics coordinators, and healthcare operations teams frequently manage incoming patient test cases inside Jira or Jira Service Management, yet lab and DNA panel results arrive as raw CSV or JSON spreadsheets. Technicians must manually scan rows for out-of-range quantitative biomarkers and unexpected genetic variants, compare follow-up samples by hand to identify longitudinal changes per patient, and copy-paste summaries to alert reviewing physicians.

This manual workflow creates three critical risks:
1. **Delayed Escalation of Urgent Anomalies:** Critical genetic variants (e.g., pathogenic *BRCA1* deletions) and life-threatening biomarker levels (e.g., severe hyperkalemia or anemia) can be buried among dozens of normal rows.
2. **Error-Prone Multi-Sample Tracking:** Manually diffing sequential patient samples (`SMP-01`, `SMP-02`, `SMP-03`) makes it easy to miss markers that shifted from `Normal` to `Abnormal` or crossed into `Critical`.
3. **Accidental Patient Data (PII) Exposure:** Copy-pasting raw spreadsheets or patient identifiers into Jira ticket comments and notifications exposes sensitive genetic and clinical data across workspace logs.

## Our Solution
**MedTriage Ops** brings automated Multi-DNA and clinical lab variance triage directly into the Jira Issue Panel, paired with a context-aware **Rovo Clinical Ops Assistant**. The moment a lab or DNA panel file is attached to a Jira ticket, MedTriage Ops evaluates every `numeric` and `genotype` marker against reference/critical thresholds and baseline alleles, automatically pins **Critical** variances to the top, highlights multi-sample diffs per patient, masks patient identifiers by default (`PT-****-001`), logs every access or escalation to a tamper-evident audit trail, and enables PII-safe physician escalation in one click.