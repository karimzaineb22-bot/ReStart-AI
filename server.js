
require("dotenv").config();

const express = require("express");
const Groq = require("groq-sdk");

const app = express();
const PORT = process.env.PORT || 3001;

const groq = new Groq({
    apiKey: process.env.GROQ_API_KEY
});

app.use(express.json({ limit: "50kb" }));
app.use(express.static(__dirname));

app.post("/api/recover", async (req, res) => {
    try {
        const { task, context } = req.body || {};

        if (!task || typeof task !== "string" || !task.trim()) {
            return res.status(400).json({
                error: "Please describe what you want help recovering."
            });
        }

        if (task.length > 500) {
            return res.status(400).json({
                error: "Please keep your message under 500 characters."
            });
        }

        const safeContext =
            context && typeof context === "object"
                ? JSON.stringify(context).slice(0, 12000)
                : "No saved project information was provided.";

        const completion = await groq.chat.completions.create({
            model: "openai/gpt-oss-120b",
            messages: [
                {
                    role: "system",
                    content: `
You are Magic Star, the friendly AI assistant inside ReStart AI.

Help users resume their saved projects and tasks.

Use the actual project and task information supplied.
Never invent completed tasks or claim suggestions are saved.
Prioritize existing pending tasks.
Suggest NEW tasks only when useful.
Keep advice practical and beginner-friendly.

Return ONLY valid JSON in exactly this format:

{
  "plan": "A friendly recovery plan with these headings: YOUR PROJECT AT A GLANCE, WHAT YOU HAVE ALREADY DONE, WHAT IS STILL PENDING, YOUR NEXT BEST ACTION, and A LITTLE REMINDER.",
  "suggestedTasks": [
    {
      "text": "A short, specific new task",
      "reason": "Why this task would be useful"
    }
  ]
}

Rules for suggestedTasks:
- Return 0 to 5 suggestions.
- Suggest tasks relevant to the user's actual project.
- Do not repeat existing tasks, including completed tasks.
- Do not suggest a task that is already pending.
- If there is no clear project context, return an empty array.
- Suggestions are ideas only, not saved tasks.
- Keep each task short and actionable.
`
                },
                {
                    role: "user",
                    content: `
SAVED PROJECTS AND TASKS:
${safeContext}

USER'S RECOVERY REQUEST:
${task.trim()}
`
                }
            ],
            temperature: 0.4,
            max_tokens: 1400
        });

        const raw = completion.choices[0]?.message?.content || "";

        const cleaned = raw
            .replace(/^```json\s*/i, "")
            .replace(/^```\s*/, "")
            .replace(/\s*```$/, "")
            .trim();

        const result = JSON.parse(cleaned);

        if (typeof result.plan !== "string") {
            throw new Error("AI returned an invalid recovery plan.");
        }

        const suggestedTasks = Array.isArray(result.suggestedTasks)
            ? result.suggestedTasks
                .filter(item =>
                    item &&
                    typeof item.text === "string" &&
                    item.text.trim()
                )
                .slice(0, 5)
                .map(item => ({
                    text: item.text.trim(),
                    reason: typeof item.reason === "string"
                        ? item.reason
                        : ""
                }))
            : [];

        res.json({
            plan: result.plan,
            suggestedTasks
        });

    } catch (error) {
        console.error("Recovery error:", error.message);

        res.status(500).json({
            error: "Magic Star couldn't create your recovery plan. Please try again."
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
