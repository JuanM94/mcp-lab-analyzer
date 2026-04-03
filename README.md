# 🔬 Lab Results Analyzer — MCP Server for Healthcare

A Model Context Protocol (MCP) server that gives AI agents the ability to retrieve, analyze, and summarize patient lab results from FHIR servers. Built for the [Agents Assemble](https://agents-assemble.devpost.com/) hackathon on the [Prompt Opinion](https://www.promptopinion.ai/) platform.

## 🎯 What It Does

Lab Results Analyzer is an MCP "Superpower" — a tool that any healthcare AI agent can pick up and use to:

- **Retrieve lab results** from a FHIR server for the current patient
- **Analyze trends** in specific lab values over time (e.g., "Is glucose trending up?")
- **Flag abnormal results** automatically, highlighting critical values that need immediate attention
- **Generate patient-friendly summaries** of recent lab work in plain language

## 🏥 The Problem

Clinicians spend significant time manually reviewing lab results, identifying trends, and flagging concerning values. Patients receive lab reports full of cryptic numbers and medical jargon. This tool bridges both gaps:

- **For clinicians:** Instant triage of lab results, trend analysis, and abnormal flagging
- **For patients:** Clear, plain-language summaries of what their labs mean

## 🛠️ MCP Tools

| Tool | Description |
|------|-------------|
| `get_lab_results` | Retrieve patient lab observations from FHIR, sorted by date |
| `analyze_lab_trends` | Track a specific lab value over time with trend analysis |
| `flag_abnormal_results` | Scan results against reference ranges, highlight critical values |
| `generate_lab_summary` | Create patient-friendly plain-language lab summary |

## 🔐 FHIR Context Integration

This server supports Prompt Opinion's FHIR context extension (`ai.promptopinion/fhir-context`). When integrated with the Prompt Opinion platform:

1. Patient context is passed automatically via headers
2. The server queries the FHIR server using scoped, time-limited tokens
3. No patient data is stored — all queries are real-time

### Headers Used
- `X-FHIR-Server-URL` — FHIR server endpoint
- `X-FHIR-Access-Token` — Authorization token
- `X-Patient-ID` — Current patient identifier

## 📊 Reference Ranges

The analyzer includes reference ranges for 20+ common lab tests:

- **Metabolic Panel:** Glucose, BUN, Creatinine, Sodium, Potassium, Calcium, etc.
- **Complete Blood Count:** Hemoglobin, Hematocrit, WBC, Platelets
- **Lipid Panel:** Cholesterol, LDL, HDL, Triglycerides
- **Liver Function:** ALT, AST
- **Thyroid:** TSH
- **Diabetes:** Hemoglobin A1c
- **Kidney:** eGFR

Results are classified as: ✅ NORMAL | ⚠️ HIGH/LOW | 🚨 CRITICAL HIGH/LOW

## 🚀 Quick Start

```bash
# Install
npm install

# Run
npm start

# Or with environment variables for standalone testing
FHIR_URL=http://hapi.fhir.org/baseR4 PATIENT_ID=example npm start
```

The server starts on port 3847 by default.

### Endpoints
- `GET /sse` — MCP SSE transport endpoint
- `POST /messages` — MCP message handler
- `GET /health` — Health check

## 🏗️ Architecture

```
┌──────────────────────┐     ┌─────────────────────┐
│   Prompt Opinion     │────▶│  Lab Results         │
│   Platform           │     │  Analyzer MCP        │
│                      │◀────│  Server              │
│  ┌──────────────┐    │     └──────┬──────────────┘
│  │ Healthcare   │    │            │
│  │ AI Agent     │    │            │ FHIR API
│  └──────────────┘    │            ▼
└──────────────────────┘     ┌─────────────────────┐
                             │  FHIR Server         │
                             │  (Patient Data)      │
                             └─────────────────────┘
```

## 🏆 Built For

**Agents Assemble — The Healthcare AI Endgame**
- Category: Option 1 — Build a Superpower (MCP Server)
- Platform: [Prompt Opinion](https://www.promptopinion.ai/)
- Standards: MCP, FHIR R4

## 📝 License

MIT
