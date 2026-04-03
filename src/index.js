import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { SSEServerTransport } from "@modelcontextprotocol/sdk/server/sse.js";
import express from "express";
import { z } from "zod";

const app = express();
const PORT = process.env.PORT || 3847;

// Store FHIR context per session
const sessionContexts = new Map();
const transports = new Map();

// Reference ranges for common labs
const REFERENCE_RANGES = {
  "Glucose": { low: 70, high: 100, unit: "mg/dL", critical_low: 50, critical_high: 400 },
  "Blood Urea Nitrogen": { low: 7, high: 20, unit: "mg/dL" },
  "BUN": { low: 7, high: 20, unit: "mg/dL" },
  "Creatinine": { low: 0.6, high: 1.2, unit: "mg/dL", critical_high: 10 },
  "Sodium": { low: 136, high: 145, unit: "mEq/L", critical_low: 120, critical_high: 160 },
  "Potassium": { low: 3.5, high: 5.0, unit: "mEq/L", critical_low: 2.5, critical_high: 6.5 },
  "Chloride": { low: 98, high: 106, unit: "mEq/L" },
  "CO2": { low: 23, high: 29, unit: "mEq/L" },
  "Calcium": { low: 8.5, high: 10.5, unit: "mg/dL", critical_low: 6.0, critical_high: 13.0 },
  "Hemoglobin": { low: 12.0, high: 17.5, unit: "g/dL", critical_low: 7.0 },
  "Hematocrit": { low: 36, high: 51, unit: "%" },
  "WBC": { low: 4.5, high: 11.0, unit: "K/uL", critical_high: 30.0 },
  "White Blood Cell": { low: 4.5, high: 11.0, unit: "K/uL", critical_high: 30.0 },
  "Platelets": { low: 150, high: 400, unit: "K/uL", critical_low: 50, critical_high: 1000 },
  "Cholesterol": { low: 0, high: 200, unit: "mg/dL" },
  "LDL": { low: 0, high: 100, unit: "mg/dL" },
  "HDL": { low: 40, high: 999, unit: "mg/dL" },
  "Triglycerides": { low: 0, high: 150, unit: "mg/dL" },
  "ALT": { low: 7, high: 56, unit: "U/L" },
  "AST": { low: 10, high: 40, unit: "U/L" },
  "TSH": { low: 0.4, high: 4.0, unit: "mIU/L" },
  "A1c": { low: 0, high: 5.7, unit: "%" },
  "eGFR": { low: 60, high: 999, unit: "mL/min/1.73m2" },
};

function classifyResult(name, value) {
  for (const [key, range] of Object.entries(REFERENCE_RANGES)) {
    if (name.toLowerCase().includes(key.toLowerCase())) {
      if (range.critical_low && value < range.critical_low) return { status: "CRITICAL LOW", range, matched: key };
      if (value < range.low) return { status: "LOW", range, matched: key };
      if (range.critical_high && value > range.critical_high) return { status: "CRITICAL HIGH", range, matched: key };
      if (value > range.high) return { status: "HIGH", range, matched: key };
      return { status: "NORMAL", range, matched: key };
    }
  }
  return { status: "UNKNOWN", range: null, matched: null };
}

async function fhirFetch(fhirUrl, fhirToken, path) {
  const url = `${fhirUrl}/${path}`;
  const headers = { Accept: "application/fhir+json" };
  if (fhirToken) headers.Authorization = `Bearer ${fhirToken}`;
  const res = await fetch(url, { headers });
  if (!res.ok) throw new Error(`FHIR ${res.status}: ${res.statusText}`);
  return res.json();
}

// Get FHIR context for current session (set by middleware)
let currentSessionId = null;

function getFhirContext() {
  const ctx = sessionContexts.get(currentSessionId) || {};
  return {
    fhirUrl: ctx.fhirUrl || process.env.FHIR_URL,
    fhirToken: ctx.fhirToken || process.env.FHIR_TOKEN,
    patientId: ctx.patientId || process.env.PATIENT_ID,
  };
}

function createServer(sessionId) {
  const server = new McpServer({
    name: "Lab Results Analyzer",
    version: "1.0.0",
  });

  // Override server info to include FHIR extension
  const origConnect = server.connect.bind(server);
  server.connect = async function (transport) {
    await origConnect(transport);
    // The extension declaration happens in the initialize response
    // We need to intercept the server capabilities
  };

  // Tool 1: Get lab results
  server.tool(
    "get_lab_results",
    "Retrieve lab results for the current patient from the FHIR server. Returns observations sorted by date.",
    {
      category: z.string().optional().describe("Filter: 'laboratory', 'vital-signs'. Default: 'laboratory'"),
      count: z.number().optional().describe("Max results (default: 50)"),
    },
    async (args) => {
      const { fhirUrl, fhirToken, patientId } = getFhirContext();
      if (!fhirUrl || !patientId) {
        return { content: [{ type: "text", text: "Error: FHIR context not available. Ensure patient context is set in Prompt Opinion." }] };
      }

      try {
        const category = args.category || "laboratory";
        const count = args.count || 50;
        const path = `Observation?patient=${patientId}&category=${category}&_count=${count}&_sort=-date`;
        const bundle = await fhirFetch(fhirUrl, fhirToken, path);
        const entries = bundle.entry || [];

        if (entries.length === 0) {
          return { content: [{ type: "text", text: "No lab results found for this patient." }] };
        }

        const results = entries.map((e) => {
          const obs = e.resource;
          return {
            name: obs.code?.coding?.[0]?.display || obs.code?.text || "Unknown",
            value: obs.valueQuantity?.value,
            unit: obs.valueQuantity?.unit || "",
            date: obs.effectiveDateTime || obs.issued || "Unknown",
            loinc: obs.code?.coding?.[0]?.code,
          };
        });

        return { content: [{ type: "text", text: JSON.stringify({ total: entries.length, results }, null, 2) }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }] };
      }
    }
  );

  // Tool 2: Analyze trends
  server.tool(
    "analyze_lab_trends",
    "Analyze trends in a specific lab value over time. Shows direction, statistics, and classification.",
    {
      labName: z.string().describe("Lab test name (e.g., 'Glucose', 'A1c', 'Creatinine')"),
      months: z.number().optional().describe("Months to look back (default: 12)"),
    },
    async (args) => {
      const { fhirUrl, fhirToken, patientId } = getFhirContext();
      if (!fhirUrl || !patientId) {
        return { content: [{ type: "text", text: "Error: FHIR context not available." }] };
      }

      try {
        const months = args.months || 12;
        const since = new Date();
        since.setMonth(since.getMonth() - months);
        const path = `Observation?patient=${patientId}&category=laboratory&_count=200&_sort=date&date=ge${since.toISOString().split("T")[0]}`;
        const bundle = await fhirFetch(fhirUrl, fhirToken, path);

        const matching = (bundle.entry || [])
          .map((e) => e.resource)
          .filter((obs) => {
            const display = (obs.code?.coding?.[0]?.display || obs.code?.text || "").toLowerCase();
            return display.includes(args.labName.toLowerCase());
          })
          .map((obs) => ({
            date: obs.effectiveDateTime || obs.issued,
            value: obs.valueQuantity?.value,
            unit: obs.valueQuantity?.unit || "",
          }))
          .filter((r) => r.value !== undefined)
          .sort((a, b) => new Date(a.date) - new Date(b.date));

        if (matching.length === 0) {
          return { content: [{ type: "text", text: `No "${args.labName}" results found in past ${months} months.` }] };
        }

        const values = matching.map((r) => r.value);
        const first = values[0], last = values[values.length - 1];
        const change = last - first;
        const pctChange = ((change / first) * 100).toFixed(1);
        let trend = "stable";
        if (Math.abs(Number(pctChange)) > 10) trend = change > 0 ? "increasing" : "decreasing";
        else if (Math.abs(Number(pctChange)) > 5) trend = change > 0 ? "slightly increasing" : "slightly decreasing";

        const cls = classifyResult(args.labName, last);

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              labName: args.labName,
              dataPoints: matching.length,
              trend,
              percentChange: `${pctChange}%`,
              current: { value: last, status: cls.status },
              referenceRange: cls.range ? `${cls.range.low}-${cls.range.high} ${cls.range.unit}` : "N/A",
              stats: {
                min: Math.min(...values),
                max: Math.max(...values),
                avg: Number((values.reduce((a, b) => a + b, 0) / values.length).toFixed(2)),
              },
              history: matching,
            }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }] };
      }
    }
  );

  // Tool 3: Flag abnormals
  server.tool(
    "flag_abnormal_results",
    "Scan recent lab results and flag any outside normal ranges. Highlights critical values requiring immediate attention.",
    {
      days: z.number().optional().describe("Look back days (default: 90)"),
    },
    async (args) => {
      const { fhirUrl, fhirToken, patientId } = getFhirContext();
      if (!fhirUrl || !patientId) {
        return { content: [{ type: "text", text: "Error: FHIR context not available." }] };
      }

      try {
        const days = args.days || 90;
        const since = new Date();
        since.setDate(since.getDate() - days);
        const path = `Observation?patient=${patientId}&category=laboratory&_count=200&_sort=-date&date=ge${since.toISOString().split("T")[0]}`;
        const bundle = await fhirFetch(fhirUrl, fhirToken, path);

        const flagged = [], normal = [];
        for (const entry of bundle.entry || []) {
          const obs = entry.resource;
          const name = obs.code?.coding?.[0]?.display || obs.code?.text || "Unknown";
          const value = obs.valueQuantity?.value;
          if (value === undefined) continue;

          const cls = classifyResult(name, value);
          const result = {
            name, value,
            unit: obs.valueQuantity?.unit || "",
            date: obs.effectiveDateTime || obs.issued,
            status: cls.status,
            ...(cls.range && { range: `${cls.range.low}-${cls.range.high}` }),
          };

          if (cls.status !== "NORMAL" && cls.status !== "UNKNOWN") flagged.push(result);
          else normal.push(result);
        }

        const critical = flagged.filter((r) => r.status.includes("CRITICAL"));
        const severity = { "CRITICAL HIGH": 0, "CRITICAL LOW": 1, HIGH: 2, LOW: 3 };
        flagged.sort((a, b) => (severity[a.status] ?? 99) - (severity[b.status] ?? 99));

        return {
          content: [{
            type: "text",
            text: JSON.stringify({
              period: `Last ${days} days`,
              scanned: (bundle.entry || []).length,
              abnormal: flagged.length,
              critical: critical.length,
              summary: critical.length > 0
                ? `⚠️ ${critical.length} CRITICAL result(s) need immediate review!`
                : flagged.length > 0
                  ? `${flagged.length} abnormal result(s). Review recommended.`
                  : "All results within normal ranges. ✅",
              criticalResults: critical,
              abnormalResults: flagged.filter((r) => !r.status.includes("CRITICAL")),
            }, null, 2),
          }],
        };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }] };
      }
    }
  );

  // Tool 4: Generate summary
  server.tool(
    "generate_lab_summary",
    "Generate a patient-friendly summary of recent lab results in plain language.",
    {
      includeNormal: z.boolean().optional().describe("Include normal results (default: false)"),
    },
    async (args) => {
      const { fhirUrl, fhirToken, patientId } = getFhirContext();
      if (!fhirUrl || !patientId) {
        return { content: [{ type: "text", text: "Error: FHIR context not available." }] };
      }

      try {
        const path = `Observation?patient=${patientId}&category=laboratory&_count=50&_sort=-date`;
        const bundle = await fhirFetch(fhirUrl, fhirToken, path);
        const entries = bundle.entry || [];

        if (entries.length === 0) {
          return { content: [{ type: "text", text: "No lab results to summarize." }] };
        }

        // Deduplicate: keep most recent per test
        const latest = new Map();
        for (const entry of entries) {
          const obs = entry.resource;
          const name = obs.code?.coding?.[0]?.display || obs.code?.text || "Unknown";
          if (!latest.has(name) && obs.valueQuantity?.value !== undefined) {
            latest.set(name, {
              name, value: obs.valueQuantity.value,
              unit: obs.valueQuantity.unit || "",
              date: obs.effectiveDateTime || obs.issued,
            });
          }
        }

        const lines = ["# Lab Results Summary\n"];
        const abnormals = [], normals = [];

        for (const [, result] of latest) {
          const cls = classifyResult(result.name, result.value);
          if (cls.status !== "NORMAL" && cls.status !== "UNKNOWN") {
            abnormals.push({ ...result, cls });
          } else {
            normals.push({ ...result, cls });
          }
        }

        if (abnormals.length > 0) {
          lines.push("## ⚠️ Results Needing Attention\n");
          for (const item of abnormals) {
            const emoji = item.cls.status.includes("CRITICAL") ? "🚨" : "⚠️";
            lines.push(`${emoji} **${item.name}**: ${item.value} ${item.unit} — ${item.cls.status}`);
            if (item.cls.range) lines.push(`   Normal: ${item.cls.range.low}–${item.cls.range.high} ${item.cls.range.unit}`);
            lines.push(`   Date: ${item.date}\n`);
          }
        }

        if (args.includeNormal && normals.length > 0) {
          lines.push("## ✅ Normal Results\n");
          for (const item of normals) {
            lines.push(`✅ **${item.name}**: ${item.value} ${item.unit}`);
          }
          lines.push("");
        }

        lines.push(`---\n${abnormals.length} abnormal out of ${latest.size} tests.`);
        if (abnormals.length === 0) lines.push("All results look good! ✅");

        return { content: [{ type: "text", text: lines.join("\n") }] };
      } catch (err) {
        return { content: [{ type: "text", text: `Error: ${err.message}` }] };
      }
    }
  );

  return server;
}

// SSE endpoint
app.get("/sse", async (req, res) => {
  const transport = new SSEServerTransport("/messages", res);
  const server = createServer(transport.sessionId);

  transports.set(transport.sessionId, { transport, server });

  // Store FHIR context from initial connection headers
  sessionContexts.set(transport.sessionId, {
    fhirUrl: req.headers["x-fhir-server-url"],
    fhirToken: req.headers["x-fhir-access-token"],
    patientId: req.headers["x-patient-id"],
  });

  res.on("close", () => {
    transports.delete(transport.sessionId);
    sessionContexts.delete(transport.sessionId);
  });

  await server.connect(transport);
});

// Messages endpoint
app.post("/messages", express.json(), async (req, res) => {
  const sessionId = req.query.sessionId;
  const session = transports.get(sessionId);
  if (!session) return res.status(404).json({ error: "Session not found" });

  // Update FHIR context from headers (may change per request)
  const fhirUrl = req.headers["x-fhir-server-url"];
  const fhirToken = req.headers["x-fhir-access-token"];
  const patientId = req.headers["x-patient-id"];
  if (fhirUrl || patientId) {
    sessionContexts.set(sessionId, { fhirUrl, fhirToken, patientId });
  }

  // Set current session for tool handlers
  currentSessionId = sessionId;

  await session.transport.handlePostMessage(req, res);
});

// Health check
app.get("/health", (req, res) => {
  res.json({ status: "ok", name: "Lab Results Analyzer", version: "1.0.0", tools: 4 });
});

app.listen(PORT, () => {
  console.log(`🔬 Lab Results Analyzer MCP server on port ${PORT}`);
  console.log(`   SSE: http://localhost:${PORT}/sse`);
  console.log(`   Health: http://localhost:${PORT}/health`);
});
