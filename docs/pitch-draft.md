# MedTriage Ops — Pitch, Problem Statement & Clinical Safety Overview

## 1. General Project Description
**MedTriage Ops** is a Jira-native clinical lab and Multi-DNA triage and variance analysis hub built on **Atlassian Forge** (Jira + Rovo). It helps diagnostic laboratory technicians, genomics coordinators, and clinical operations teams automatically parse attached patient lab or DNA panel files (CSV/JSON), sort abnormalities by urgency (`Critical` → `Abnormal` → `Normal`), compare changes across follow-up samples per patient, and escalate critical cases to reviewing physicians—all without exposing raw patient data in comments or notifications.

## 2. Problem Statement
Clinical lab and genomics teams frequently track diagnostic cases inside Jira or Jira Service Management, but lab and DNA test results arrive as raw CSV or JSON spreadsheets. Technicians must manually scan rows for out-of-range biomarkers or unexpected genetic variants, compare follow-up samples by hand to track changes per patient, and copy-paste summaries to alert doctors—creating dangerous delays on critical anomalies and risking accidental patient data (PII) leaks in ticket threads.

## 3. Solution
**MedTriage Ops** brings automated variance triage directly into the Jira Issue Panel and pairs it with a context-aware **Rovo Clinical Ops Assistant**. The moment a lab or DNA panel file is attached to a Jira ticket, MedTriage Ops evaluates every marker against reference/critical thresholds and baseline genotypes, pins critical variances to the top, masks patient identifiers by default (`PT-****-001`), computes longitudinal diffs across samples, and logs every access or escalation to a tamper-evident audit trail.

## 4. Clinical Safety & Privacy Disclaimer ("Not Medical Advice")
> **Disclaimer — Not Medical Advice:**
> MedTriage Ops is an operational workflow, administrative prioritization, and decision-support tool—**not** a medical or clinical diagnostic device. It never issues final clinical diagnoses, genetic counseling, or treatment recommendations, and must never replace independent evaluation by a licensed physician, clinical geneticist, or qualified healthcare provider. All automated severity flags (`Critical`, `Abnormal`, `Normal`), multi-sample comparisons, and Rovo agent summaries rely strictly on user-supplied thresholds and require licensed physician sign-off before clinical action. In the event of a critical finding or medical emergency, follow your institution's established clinical escalation protocols immediately.
>
> *Privacy & Synthetic Data Notice: All hackathon testing, Jira sample tickets (`LAB-1`–`LAB-5`), and repository datasets (`sample-data/`) use 100% synthetic, fictional patient records.*

## 5. Core Features Summary
1. **Results Tab (Auto-Sort & Triage):** Parses attached CSV/JSON panels (`numeric` ranges + `genotype` baselines) and sorts rows automatically from **Critical (Red)** → **Abnormal (Yellow)** → **Normal (Green)**.
2. **Compare Tab (Multi-Sample Diff):** Compares a patient's current panel against earlier samples (`SMP-01`, `SMP-02`, etc.) to highlight markers that worsened, improved, or newly crossed into `Critical`.
3. **Privacy-First PII Masking:** Masks patient IDs by default (e.g., `PT-****-001`). Authorized staff click **Unmask** only when necessary, recording user and timestamp.
4. **Audit Trail Tab:** Stores an immutable log in `@forge/kvs` tracking every file parse, ID unmask, and physician escalation.
5. **PII-Safe Physician Escalation:** One-click **Escalate** sets Jira priority to `High`, adds the `critical-result` label, and posts a clean `@mention` alert containing only the Case ID and urgency tier—never raw DNA or patient names.
6. **Rovo Clinical Ops Assistant:** Context-aware agent powered by `get-lab-variances`, `list-critical-cases`, and `escalate-case` (with human confirmation).

## 6. Judge & Video Walkthrough Flow (5-Step Demo)
1. **Attach & Auto-Sort (`LAB-1`):** Open `LAB-1` with `patient_001_critical.csv` attached and open **MedTriage Ops** → Critical markers (`BRCA1 c.68_69delAG`, `Potassium 6.4`, `Hemoglobin 6.2`) pin to the top in red.
2. **PII Unmask & Audit Trail (`LAB-1`):** Click **Unmask Patient ID** (`PT-****-001` → `PT-2026-001`), then open the **Audit** tab to inspect timestamped parse and unmask logs.
3. **Multi-Sample Comparison (`LAB-2`):** Open `LAB-2` (`PT-2026-004` samples `SMP-01` through `SMP-03`) and click **Compare** → highlights markers that shifted from Normal → Abnormal → Critical.
4. **PII-Safe Escalation (`LAB-1`):** Click **Escalate** and select a reviewing physician → Jira sets Priority to `High`, adds `critical-result`, logs the action, and posts a PII-safe comment.
5. **Ask Rovo Handoff:** Open **Ask Rovo → MedTriage Clinical Ops Assistant** and ask: *"Summarize critical abnormalities in LAB-1 for physician handoff."* → Rovo calls `get-lab-variances`, returns a non-diagnostic summary, and offers `escalate-case` upon confirmation.