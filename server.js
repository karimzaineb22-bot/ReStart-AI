
const express = require("express");
const dotenv = require("dotenv");
const path = require("path");
const Groq = require("groq-sdk");

dotenv.config({ path: path.join(__dirname, ".env") });

const app = express();
const PORT = process.env.PORT || 3001;

app.use(express.json({ limit: "10kb" }));
app.use(express.static(__dirname));

const groq = process.env.GROQ_API_KEY
    ? new Groq({ apiKey: process.env.GROQ_API_KEY })
    : null;

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

app.post("/api/recover", async (req, res) => {
    try {
        const { task } = req.body || {};

        if (typeof task !== "string" || !task.trim()) {
            return res.status(400).json({
                error: "Please describe your unfinished work."
            });
        }

        if (task.length > 500) {
            return res.status(400).json({
                error: "Description must be under 500 characters."
            });
        }

        if (!groq) {
            return res.status(500).json({
                error: "Groq API key is missing. Check your .env file."
            });
        }

        const completion = await groq.chat.completions.create({
            model: "openai/gpt-oss-120b",
            messages: [
                {
                    role: "system",
                    content: `
You are ReStart AI, a helpful project recovery assistant.

Help users resume unfinished projects using only the information they provide.

IMPORTANT RULES:
- Never invent project details or completed work.
- Never guess the meaning of abbreviations.
- Never invent deadlines, progress or requirements.
- Identify missing information honestly.
- Give advice relevant to the actual project.
- If the technology is unknown, do not assume a programming language.
- Do not recommend unrelated tools or resources.
- Prefer simple, achievable actions.
- Keep the answer concise and encouraging.

Use these headings:

YOUR PROJECT AT A GLANCE
Summarise what the user actually told you.
Mention anything important that is unknown.

YOUR RECOVERY ROADMAP
Give up to five relevant, practical steps.
Avoid generic advice.

YOUR NEXT BEST ACTION
Give exactly one immediate action.

HELPFUL RESOURCES
Suggest only resources relevant to the described project.
Do not invent URLs. If no resource is necessary, say so.

A LITTLE REMINDER
End with one short encouraging sentence.

FORMATTING:
- Plain text only.
- Use separate lines between sections.
- Use numbered steps.
- No Markdown tables or code blocks.
- No unnecessary backslashes or HTML entities.
`
                },
                {
                    role: "user",
                    content: `My unfinished work:\n${task.trim()}`
                }
            ],
            temperature: 0.4,
            max_completion_tokens: 1400
        });

        const plan =
            completion.choices?.[0]?.message?.content?.trim();

        if (!plan) {
            return res.status(502).json({
                error: "Groq did not generate a recovery plan."
            });
        }

        return res.json({
            success: true,
            message: "Context recovery completed!",
            plan
        });

    } catch (error) {
        console.error("Groq recovery error:", error.message);

        return res.status(500).json({
            error: "Unable to generate a recovery plan. Please try again."
        });
    }
});

app.listen(PORT, () => {
    console.log("--------------------------------");
    console.log("ReStart AI server is running!");
    console.log(`Website: http://localhost:${PORT}`);
    console.log("Groq AI integration ready.");
    console.log("--------------------------------");
});
