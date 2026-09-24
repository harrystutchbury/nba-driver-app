import { App, Modal, Notice, Setting, TFile, normalizePath } from "obsidian";
import { today } from "./dates";
import { buildTaskLine, parseEffort, Priority, PRIORITY_LABEL } from "./task";
import type LifePmoPlugin from "./main";

async function ensureFolder(app: App, path: string): Promise<void> {
  const parts = normalizePath(path).split("/").filter(Boolean);
  let cur = "";
  for (const p of parts) {
    cur = cur ? `${cur}/${p}` : p;
    if (!app.vault.getAbstractFileByPath(cur)) await app.vault.createFolder(cur);
  }
}

export async function ensureFile(app: App, path: string, initial: string): Promise<TFile> {
  path = normalizePath(path);
  const existing = app.vault.getAbstractFileByPath(path);
  if (existing instanceof TFile) return existing;
  const dir = path.split("/").slice(0, -1).join("/");
  if (dir) await ensureFolder(app, dir);
  return app.vault.create(path, initial);
}

/** Inserts a task under the note's "## Tasks" heading if it has one, else appends. */
async function insertTask(app: App, file: TFile, line: string): Promise<void> {
  await app.vault.process(file, (data) => {
    const lines = data.split("\n");
    const h = lines.findIndex((l) => /^#{1,6}\s+(tasks|next actions|actions)\s*$/i.test(l));
    if (h < 0) return data.replace(/\n*$/, "\n") + line + "\n";
    let i = h + 1;
    while (i < lines.length && !/^#{1,6}\s/.test(lines[i])) i++;
    while (i > h + 1 && lines[i - 1].trim() === "") i--;
    lines.splice(i, 0, line);
    return lines.join("\n");
  });
}

export class QuickAddModal extends Modal {
  private text = "";
  private projectPath = "";
  private priority = Priority.Normal;
  private due = "";
  private scheduled = "";
  private effort = "";

  constructor(private plugin: LifePmoPlugin, defaults: { projectPath?: string; scheduled?: string } = {}) {
    super(plugin.app);
    this.projectPath = defaults.projectPath ?? "";
    this.scheduled = defaults.scheduled ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    contentEl.addClass("life-pmo-modal");
    this.titleEl.setText("Add task");

    new Setting(contentEl).setName("Task").addText((t) => {
      t.setPlaceholder("Book dentist").onChange((v) => (this.text = v));
      t.inputEl.addClass("life-pmo-wide");
      window.setTimeout(() => t.inputEl.focus(), 0);
      t.inputEl.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
          e.preventDefault();
          void this.submit();
        }
      });
    });

    const projects = Array.from(this.plugin.store.projects.values())
      .filter((p) => p.status === "active")
      .sort((a, b) => a.area.localeCompare(b.area) || a.name.localeCompare(b.name));
    new Setting(contentEl).setName("Project").addDropdown((d) => {
      d.addOption("", "Inbox");
      for (const p of projects) d.addOption(p.path, `${p.area} › ${p.name}`);
      d.setValue(this.projectPath).onChange((v) => (this.projectPath = v));
    });

    new Setting(contentEl).setName("Priority").addDropdown((d) => {
      for (const p of [Priority.Highest, Priority.High, Priority.Medium, Priority.Normal, Priority.Low, Priority.Lowest]) {
        d.addOption(String(p), PRIORITY_LABEL[p]);
      }
      d.setValue(String(this.priority)).onChange((v) => (this.priority = Number(v) as Priority));
    });

    const date = (name: string, key: "due" | "scheduled") =>
      new Setting(contentEl).setName(name).addText((t) => {
        t.inputEl.type = "date";
        t.setValue(this[key]).onChange((v) => (this[key] = v));
      });
    date("Due", "due");
    date("Do on", "scheduled");

    new Setting(contentEl).setName("Effort").addText((t) => t.setPlaceholder("45m, 1h30m").onChange((v) => (this.effort = v)));

    new Setting(contentEl).addButton((b) => b.setButtonText("Add").setCta().onClick(() => void this.submit()));
  }

  private async submit(): Promise<void> {
    if (!this.text.trim()) {
      new Notice("Give the task a name.");
      return;
    }
    const line = buildTaskLine({
      text: this.text,
      priority: this.priority,
      due: this.due || undefined,
      scheduled: this.scheduled || undefined,
      effort: this.effort ? parseEffort(this.effort) : undefined,
    });
    const target = this.projectPath
      ? this.app.vault.getAbstractFileByPath(this.projectPath)
      : await ensureFile(this.app, this.plugin.settings.inboxPath, "# Inbox\n\n## Tasks\n");
    if (!(target instanceof TFile)) {
      new Notice("Project note not found.");
      return;
    }
    await insertTask(this.app, target, line);
    new Notice(`Added to ${target.basename}`);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}

export class NewProjectModal extends Modal {
  private name = "";
  private area = "";
  private outcome = "";
  private due = "";

  constructor(private plugin: LifePmoPlugin) {
    super(plugin.app);
    this.area = plugin.settings.areas[0] ?? "";
  }

  onOpen(): void {
    const { contentEl } = this;
    this.titleEl.setText("New project");
    new Setting(contentEl).setName("Name").addText((t) => {
      t.onChange((v) => (this.name = v));
      window.setTimeout(() => t.inputEl.focus(), 0);
    });
    new Setting(contentEl).setName("Area").addDropdown((d) => {
      for (const a of this.plugin.settings.areas) d.addOption(a, a);
      d.setValue(this.area).onChange((v) => (this.area = v));
    });
    new Setting(contentEl)
      .setName("Outcome")
      .setDesc("What does done look like?")
      .addText((t) => t.onChange((v) => (this.outcome = v)));
    new Setting(contentEl).setName("Target date").addText((t) => {
      t.inputEl.type = "date";
      t.onChange((v) => (this.due = v));
    });
    new Setting(contentEl).addButton((b) => b.setButtonText("Create").setCta().onClick(() => void this.submit()));
  }

  private async submit(): Promise<void> {
    const name = this.name.trim().replace(/[\\/:*?"<>|#^[\]]/g, "");
    if (!name) {
      new Notice("Give the project a name.");
      return;
    }
    const path = `${this.plugin.settings.projectsFolder}/${name}.md`;
    if (this.app.vault.getAbstractFileByPath(normalizePath(path))) {
      new Notice("A project with that name already exists.");
      return;
    }
    const fm = [
      "---",
      "type: project",
      `area: ${this.area}`,
      "status: active",
      `created: ${today()}`,
      this.due ? `due: ${this.due}` : null,
      this.outcome ? `outcome: ${JSON.stringify(this.outcome)}` : null,
      "---",
    ].filter((l) => l !== null);
    const body = `\n# ${name}\n\n## Outcome\n${this.outcome || "_What does done look like?_"}\n\n## Tasks\n- [ ] Define the first next action\n\n## Notes\n`;
    const file = await ensureFile(this.app, path, fm.join("\n") + "\n" + body);
    await this.app.workspace.getLeaf(false).openFile(file);
    this.close();
  }

  onClose(): void {
    this.contentEl.empty();
  }
}
