import type Database from "better-sqlite3";
import type { LlmProvider } from "@auto-dev/shared/types";
import { ChatAnthropic } from "@langchain/anthropic";
import { ChatOllama } from "@langchain/ollama";
import { ChatOpenAI } from "@langchain/openai";

export interface OrchestratorLlmConfig {
  provider: LlmProvider;
  model: string | null;
  apiKey: string | null;
  ollamaBaseUrl: string | null;
}

export type OrchestratorChatModel = ChatOpenAI | ChatAnthropic | ChatOllama;

function configValue(db: Database.Database, key: string): string | null {
  const row = db.prepare("SELECT value FROM config WHERE key = ?").get(key) as { value: string } | undefined;
  if (!row) {
    return null;
  }

  const value = row.value.trim();
  return value.length > 0 ? value : null;
}

export function getOrchestratorLlmConfig(db: Database.Database): OrchestratorLlmConfig | null {
  const provider = configValue(db, "llm_provider") as LlmProvider | null;
  if (!provider) {
    return null;
  }

  return {
    provider,
    model: configValue(db, "llm_model"),
    apiKey: configValue(db, "llm_api_key"),
    ollamaBaseUrl: configValue(db, "ollama_base_url")
  };
}

export function createOrchestratorModel(db: Database.Database): OrchestratorChatModel {
  const llmConfig = getOrchestratorLlmConfig(db);
  if (!llmConfig) {
    throw new Error("Orchestrator LLM provider is not configured");
  }

  if (llmConfig.provider === "openai") {
    if (!llmConfig.apiKey) {
      throw new Error("OpenAI API key is missing in config");
    }

    return new ChatOpenAI({
      apiKey: llmConfig.apiKey,
      model: llmConfig.model ?? "gpt-4.1-mini",
      temperature: 0.1
    });
  }

  if (llmConfig.provider === "anthropic") {
    if (!llmConfig.apiKey) {
      throw new Error("Anthropic API key is missing in config");
    }

    return new ChatAnthropic({
      apiKey: llmConfig.apiKey,
      model: llmConfig.model ?? "claude-3-5-sonnet-latest",
      temperature: 0.1
    });
  }

  if (llmConfig.provider === "openrouter") {
    if (!llmConfig.apiKey) {
      throw new Error("OpenRouter API key is missing in config");
    }

    return new ChatOpenAI({
      apiKey: llmConfig.apiKey,
      model: llmConfig.model ?? "openai/gpt-4o-mini",
      temperature: 0.1,
      configuration: {
        baseURL: "https://openrouter.ai/api/v1",
        defaultHeaders: {
          "HTTP-Referer": "https://local.auto-dev",
          "X-Title": "auto-dev"
        }
      }
    });
  }

  return new ChatOllama({
    baseUrl: llmConfig.ollamaBaseUrl ?? "http://127.0.0.1:11434",
    model: llmConfig.model ?? "llama3.1",
    temperature: 0.1
  });
}
