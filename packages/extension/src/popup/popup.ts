import { renderDashboard } from "../components/Dashboard.js";
import { renderOnboardingWizard } from "../components/OnboardingWizard.js";
import { getConfig } from "../lib/api.js";
import "../content/styles.css";
import "./popup.css";

async function bootstrapPopup(): Promise<void> {
  const app = document.getElementById("app");
  if (!app) {
    return;
  }

  app.replaceChildren();
  const storage = await chrome.storage.local.get("setup_complete");
  let backendConfig = await getConfig().catch(() => null);
  const setupComplete = Boolean(storage.setup_complete) || Boolean(backendConfig?.setup_complete);
  let activeTab: "issues" | "settings" = setupComplete ? "issues" : "settings";

  const tabBar = document.createElement("div");
  tabBar.className = "popup-tabs";

  const issuesTab = document.createElement("button");
  issuesTab.className = "popup-tab";
  issuesTab.textContent = "Issues";

  const settingsTab = document.createElement("button");
  settingsTab.className = "popup-tab";
  settingsTab.textContent = "Settings";

  const content = document.createElement("div");
  content.className = "popup-content";

  async function renderActiveTab(): Promise<void> {
    issuesTab.classList.toggle("active", activeTab === "issues");
    settingsTab.classList.toggle("active", activeTab === "settings");
    content.replaceChildren();

    if (activeTab === "issues") {
      content.appendChild(await renderDashboard());
      return;
    }

    content.appendChild(
      renderOnboardingWizard({
        initialConfig: backendConfig,
        title: "Settings",
        submitLabel: "Save Settings",
        onComplete: () => {
          void (async () => {
            backendConfig = await getConfig().catch(() => backendConfig);
            activeTab = "issues";
            await renderActiveTab();
          })();
        }
      })
    );
  }

  issuesTab.onclick = () => {
    activeTab = "issues";
    void renderActiveTab();
  };
  settingsTab.onclick = () => {
    activeTab = "settings";
    void renderActiveTab();
  };

  tabBar.append(issuesTab, settingsTab);
  app.append(tabBar, content);

  if (!storage.setup_complete && setupComplete) {
    await chrome.storage.local.set({ setup_complete: true });
  }

  await renderActiveTab();
}

void bootstrapPopup();
