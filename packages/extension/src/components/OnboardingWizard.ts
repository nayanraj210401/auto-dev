import { putConfig } from "../lib/api.js";
import type { ConfigState } from "@auto-dev/shared/types";

interface OnboardingProps {
  onComplete: () => void;
  initialConfig?: ConfigState | null;
  title?: string;
  submitLabel?: string;
}

const OLLAMA_MODELS = ["llama3.1", "qwen2.5-coder", "mistral-nemo"];
const OPENROUTER_MODELS = ["openai/gpt-4o-mini", "anthropic/claude-3.5-sonnet", "google/gemini-2.0-flash"];

function setOptions(select: HTMLSelectElement, values: string[]): void {
  select.replaceChildren();
  for (const value of values) {
    const option = document.createElement("option");
    option.value = value;
    option.textContent = value;
    select.appendChild(option);
  }
}

export function renderOnboardingWizard(props: OnboardingProps): HTMLElement {
  const root = document.createElement("section");
  root.className = "autodev-card";

  const title = document.createElement("h2");
  title.textContent = props.title ?? "Auto-Dev Setup";
  root.appendChild(title);

  const username = document.createElement("input");
  username.placeholder = "GitHub username";
  username.className = "autodev-input";
  username.value = props.initialConfig?.github_username ?? "";

  const projectsDir = document.createElement("input");
  projectsDir.placeholder = "/Users/you/projects";
  projectsDir.className = "autodev-input";
  projectsDir.value = props.initialConfig?.projects_dir ?? "";

  const provider = document.createElement("select");
  provider.className = "autodev-input";
  for (const item of ["openai", "anthropic", "openrouter", "ollama"]) {
    const option = document.createElement("option");
    option.value = item;
    option.textContent = item;
    provider.appendChild(option);
  }
  provider.value = props.initialConfig?.llm_provider ?? "openai";

  const apiKey = document.createElement("input");
  apiKey.placeholder = "API key (not required for ollama)";
  apiKey.className = "autodev-input";
  apiKey.value = props.initialConfig?.llm_api_key ?? "";

  const model = document.createElement("select");
  model.className = "autodev-input";
  model.style.display = "none";

  const ollamaUrl = document.createElement("input");
  ollamaUrl.placeholder = "Ollama base URL (optional, default http://127.0.0.1:11434)";
  ollamaUrl.className = "autodev-input";
  ollamaUrl.style.display = "none";
  ollamaUrl.value = props.initialConfig?.ollama_base_url ?? "";

  const githubPat = document.createElement("input");
  githubPat.placeholder = "GitHub PAT for Draft PR creation (optional now, needed later)";
  githubPat.className = "autodev-input";
  githubPat.value = props.initialConfig?.github_pat ?? "";

  function updateVisibility(): void {
    const selected = provider.value;
    const configuredModel = props.initialConfig?.llm_model ?? "";

    if (selected === "ollama") {
      model.style.display = "block";
      model.setAttribute("aria-label", "Ollama model");
      setOptions(model, OLLAMA_MODELS);
      if (configuredModel) {
        if (!OLLAMA_MODELS.includes(configuredModel)) {
          const extra = document.createElement("option");
          extra.value = configuredModel;
          extra.textContent = configuredModel;
          model.appendChild(extra);
        }
        model.value = configuredModel;
      }
      ollamaUrl.style.display = "block";
      apiKey.placeholder = "API key (not required for ollama)";
      return;
    }

    if (selected === "openrouter") {
      model.style.display = "block";
      model.setAttribute("aria-label", "OpenRouter model");
      setOptions(model, OPENROUTER_MODELS);
      if (configuredModel) {
        if (!OPENROUTER_MODELS.includes(configuredModel)) {
          const extra = document.createElement("option");
          extra.value = configuredModel;
          extra.textContent = configuredModel;
          model.appendChild(extra);
        }
        model.value = configuredModel;
      }
      ollamaUrl.style.display = "none";
      apiKey.placeholder = "OpenRouter API key";
      return;
    }

    model.style.display = "none";
    ollamaUrl.style.display = "none";
    apiKey.placeholder = "API key";
  }

  provider.onchange = () => updateVisibility();
  updateVisibility();

  const saveButton = document.createElement("button");
  saveButton.className = "autodev-button autodev-button-primary";
  saveButton.textContent = props.submitLabel ?? "Save Setup";
  saveButton.onclick = async () => {
    saveButton.disabled = true;
    try {
      await putConfig({
        github_username: username.value.trim() || null,
        github_pat: githubPat.value.trim() || null,
        projects_dir: projectsDir.value.trim() || null,
        llm_provider: provider.value as "openai" | "anthropic" | "ollama" | "openrouter",
        llm_model: model.style.display !== "none" ? model.value : null,
        llm_api_key: apiKey.value.trim() || null,
        ollama_base_url: provider.value === "ollama" ? ollamaUrl.value.trim() || null : null
      });
      await chrome.storage.local.set({ setup_complete: true });
      props.onComplete();
    } finally {
      saveButton.disabled = false;
    }
  };

  root.append(username, projectsDir, provider, apiKey, model, ollamaUrl, githubPat, saveButton);
  return root;
}
