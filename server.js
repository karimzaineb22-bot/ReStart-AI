
const express = require("express");
const dotenv = require("dotenv");
const path = require("path");

dotenv.config({ path: path.join(__dirname, ".env") });

const app = express();
const PORT = 3001;

app.use(express.json());
app.use(express.static(__dirname));

app.get("/", (req, res) => {
    res.sendFile(path.join(__dirname, "index.html"));
});

// Gemini AI Context Recovery
app.post("/api/recover", async (req, res) => {
    try {
        const { task } = req.body;

        if (!task || typeof task !== "string" || !task.trim()) {
            return res.status(400).json({
                error: "Please describe your unfinished work."
            });
        }

        if (task.length > 500) {
            return res.status(400).json({
                error: "Description must be under 500 characters."
            });
        }

        const apiKey = process.env.GEMINI_API_KEY;

        if (!apiKey) {
            return res.status(500).json({
                error: "Gemini API key is missing."
            });
        }

        const prompt = `
You are ReStart AI, an intelligent productivity assistant.

A user has unfinished work and needs help continuing.

Their description:
${task}

Generate a personalized recovery plan containing:

1. Understanding of their unfinished work.
2. Five practical steps to continue.
3. The most important next action.
4. Helpful learning resources or documentation suggestions.

Be clear, supportive and practical.
Return plain text with headings.
`;

        const response = await fetch(
            "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=" +
            encodeURIComponent(apiKey),
            {
                method: "POST",
                headers: {
                    "Content-Type": "application/json"
                },
                body: JSON.stringify({
                    contents: [{
                        parts: [{ text: prompt }]
                    }]
                })
            }
        );

        const data = await response.json();

        if (!response.ok) {
            console.error("Gemini error:", data);

            return res.status(502).json({
                error: "Gemini AI failed. Check your API key and model access."
            });
        }

        const plan =
            data.candidates?.[0]?.content?.parts
                ?.map(part => part.text || "")
                .join("\n")
                .trim();

        if (!plan) {
            return res.status(502).json({
                error: "Gemini did not generate a recovery plan."
            });
        }

        return res.json({
            success: true,
            message: "Context recovery completed!",
            plan: plan
        });

    } catch (error) {
        console.error("Recovery error:", error);

        return res.status(500).json({
            error: "Unable to connect to Gemini AI."
        });
    }
});

app.listen(PORT, () => {
    console.log("--------------------------------");
    console.log("ReStart AI server is running!");
    console.log(`Website: http://localhost:${PORT}`);
    console.log("Gemini AI integration ready.");
    console.log("--------------------------------");
});
