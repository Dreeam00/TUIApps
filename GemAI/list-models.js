import { GoogleGenerativeAI } from "@google/generative-ai";
import * as dotenv from "dotenv";
dotenv.config();

async function run() {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  try {
    const models = await genAI.getGenerativeModel({ model: "gemini-1.5-flash" }).listModels();
    console.log("Available models:");
    models.models.forEach((m) => {
      console.log(`- ${m.name} (Methods: ${m.supportedGenerationMethods.join(", ")})`);
    });
  } catch (e) {
    // getGenerativeModel doesn't have listModels directly in some versions, 
    // it's usually on the genAI object or via a different path in v1.
    try {
        // Alternative way to list models if above fails
        const response = await fetch(`https://generativelanguage.googleapis.com/v1beta/models?key=${process.env.GEMINI_API_KEY}`);
        const data = await response.json();
        console.log("Models from Fetch API:");
        data.models?.forEach(m => console.log(`- ${m.name}`));
    } catch (e2) {
        console.error("Error listing models:", e2.message);
    }
  }
}

run();
