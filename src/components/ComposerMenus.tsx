import { ReactNode, useState } from "react";
import { Brain, Check, FolderOpen, Sparkles, Wrench } from "lucide-react";
import { CustomTool } from "../db/customTools";
import { McpToolInfo } from "../db/mcp";
import { Skill } from "../db/skills";
import { AGENT_TOOLS } from "../lib/agentTools";
import { BUILTIN_TOOLS } from "../lib/builtinTools";
import { REASONING_BUDGET_OPTIONS, ReasoningBudgetPreset } from "../lib/chatStream";
import { BrowseButton } from "./PathInput";
import { Button, inputClass, Popover, Switch } from "./ui";

function TriggerLabel({
  icon,
  label,
  value,
}: {
  icon: ReactNode;
  label: string;
  value: string | null;
}) {
  return (
    <>
      <span className={value ? "text-straw-ink" : "text-dim"}>{icon}</span>
      <span className={value ? "" : "text-dim"}>{label}</span>
      {value && <span className="font-semibold text-straw-ink">{value}</span>}
    </>
  );
}

export function ThinkingMenu({
  value,
  onChange,
}: {
  value: ReasoningBudgetPreset;
  onChange: (preset: ReasoningBudgetPreset) => void;
}) {
  const names: Record<ReasoningBudgetPreset, [string, string]> = {
    off: ["Off", "Answer straight away"],
    low: ["Low", "Up to 512 tokens"],
    medium: ["Medium", "Up to 2,048 tokens"],
    high: ["High", "Up to 8,192 tokens"],
    max: ["Max", "No limit"],
  };
  return (
    <Popover
      title="How long the model may think before answering"
      width="w-60"
      trigger={
        <TriggerLabel
          icon={<Brain size={15} aria-hidden />}
          label="Thinking"
          value={value === "off" ? null : names[value][0]}
        />
      }
    >
      {(close) => (
        <div className="p-1.5">
          {REASONING_BUDGET_OPTIONS.map((opt) => (
            <button
              key={opt.value}
              type="button"
              aria-pressed={opt.value === value}
              onClick={() => {
                onChange(opt.value);
                close();
              }}
              className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm hover:bg-tint"
            >
              <span className="w-16 font-semibold">{names[opt.value][0]}</span>
              <span className="flex-1 text-xs text-dim">{names[opt.value][1]}</span>
              {opt.value === value && <Check size={15} className="text-straw-ink" aria-hidden />}
            </button>
          ))}
        </div>
      )}
    </Popover>
  );
}

function ToolRow({
  name,
  detail,
  checked,
  onToggle,
}: {
  name: string;
  detail: string;
  checked: boolean;
  onToggle: () => void;
}) {
  return (
    <div className="flex items-center gap-3 px-2 py-1.5">
      <div className="min-w-0 flex-1">
        <div className="truncate text-sm">{name}</div>
        <div className="truncate text-xs text-dim">{detail}</div>
      </div>
      <Switch checked={checked} onChange={onToggle} label={name} />
    </div>
  );
}

function ToolGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div>
      <h3 className="px-2 py-1 text-xs text-dim">{title}</h3>
      {children}
    </div>
  );
}

type ToolsMenuProps = {
  enabledBuiltinToolIds: string[];
  customTools: CustomTool[];
  mcpTools: McpToolInfo[];
  disabledMcpToolNames: string[];
  agentModeEnabled: boolean;
  agentRootPath: string;
  onToggleBuiltinTool: (toolId: string) => void;
  onToggleCustomTool: (tool: CustomTool) => void;
  onToggleMcpTool: (namespacedName: string) => void;
  onToggleAgentMode: () => void;
  onSetAgentRootPath: (path: string) => void;
  onDisableAllTools: () => void;
};

export function ToolsMenu(props: ToolsMenuProps) {
  const agentOn = props.agentModeEnabled && props.agentRootPath.trim() !== "";
  const count =
    props.enabledBuiltinToolIds.length +
    props.customTools.filter((t) => t.enabled).length +
    props.mcpTools.filter(
      (t) => !props.disabledMcpToolNames.includes(t.namespaced_name),
    ).length +
    (agentOn ? AGENT_TOOLS.length : 0);

  return (
    <Popover
      title="Choose which tools the model can use"
      width="w-88"
      trigger={
        <TriggerLabel
          icon={<Wrench size={15} aria-hidden />}
          label="Tools"
          value={count > 0 ? String(count) : null}
        />
      }
    >
      {() => <ToolsPanel {...props} agentOn={agentOn} count={count} />}
    </Popover>
  );
}

function ToolsPanel({
  enabledBuiltinToolIds,
  customTools,
  mcpTools,
  disabledMcpToolNames,
  agentModeEnabled,
  agentRootPath,
  onToggleBuiltinTool,
  onToggleCustomTool,
  onToggleMcpTool,
  onToggleAgentMode,
  onSetAgentRootPath,
  onDisableAllTools,
  agentOn,
  count,
}: ToolsMenuProps & { agentOn: boolean; count: number }) {
  const [folder, setFolder] = useState(agentRootPath);

  const attach = (picked = folder) => {
    const path = picked.trim();
    setFolder(path);
    onSetAgentRootPath(path);
    if (path && !agentModeEnabled) onToggleAgentMode();
  };

  return (
    <div className="max-h-[min(30rem,65vh)] space-y-3 overflow-y-auto p-2">
      <div className="space-y-2 p-2">
        <div className="flex items-center gap-3">
          <FolderOpen size={18} aria-hidden className="text-dim" />
          <div className="min-w-0 flex-1">
            <div className="text-sm font-semibold">Work in a folder</div>
            <div className="text-xs text-dim">
              Reads files by itself. Asks before it writes, moves or deletes.
            </div>
          </div>
          <Switch
            checked={agentOn}
            onChange={() => (agentRootPath.trim() ? onToggleAgentMode() : attach())}
            label="Work in a folder"
          />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <input
            type="text"
            aria-label="Folder path"
            spellCheck={false}
            value={folder}
            onChange={(e) => setFolder(e.target.value)}
            onKeyDown={(e) => e.key === "Enter" && attach()}
            placeholder="~/Projects/my-folder"
            className={`${inputClass} h-8 font-mono`}
          />
          <BrowseButton
            kind="folder"
            current={folder}
            label="Browse for a folder to work in"
            onPick={attach}
          />
          <Button onClick={() => attach()} disabled={folder.trim() === agentRootPath && agentOn}>
            Use folder
          </Button>
        </div>
      </div>

      <ToolGroup title="Built in">
        {BUILTIN_TOOLS.map((t) => (
          <ToolRow
            key={t.id}
            name={t.label}
            detail={t.summary}
            checked={enabledBuiltinToolIds.includes(t.id)}
            onToggle={() => onToggleBuiltinTool(t.id)}
          />
        ))}
      </ToolGroup>
      {customTools.length > 0 && (
        <ToolGroup title="Your HTTP tools">
          {customTools.map((t) => (
            <ToolRow
              key={t.id}
              name={t.name}
              detail={t.description || t.url_template}
              checked={t.enabled}
              onToggle={() => onToggleCustomTool(t)}
            />
          ))}
        </ToolGroup>
      )}
      {mcpTools.length > 0 && (
        <ToolGroup title="From MCP servers">
          {mcpTools.map((t) => (
            <ToolRow
              key={t.namespaced_name}
              name={t.name}
              detail={t.server_name}
              checked={!disabledMcpToolNames.includes(t.namespaced_name)}
              onToggle={() => onToggleMcpTool(t.namespaced_name)}
            />
          ))}
        </ToolGroup>
      )}
      {count > 0 && (
        <Button variant="ghost" className="w-full" onClick={onDisableAllTools}>
          Turn all tools off
        </Button>
      )}
    </div>
  );
}

export function SkillsMenu({
  skills,
  onToggleSkill,
  onAttachSkill,
  onManageSkills,
}: {
  skills: Skill[];
  onToggleSkill: (skill: Skill) => void;
  onAttachSkill: (skillId: string) => void;
  onManageSkills: () => void;
}) {
  const always = skills.filter((s) => s.enabled && s.trigger_mode === "always").length;
  return (
    <Popover
      title="Use a skill"
      trigger={
        <TriggerLabel
          icon={<Sparkles size={15} aria-hidden />}
          label="Skills"
          value={always > 0 ? String(always) : null}
        />
      }
    >
      {(close) => (
        <div className="max-h-[min(24rem,60vh)] overflow-y-auto p-2">
          <p className="px-2 py-1 text-xs text-dim">
            {skills.length === 0
              ? "Skills are instructions you can reuse in any chat."
              : "Pick one for your next message, or type / in the message box."}
          </p>
          {skills.map((s) => (
            <div key={s.id} className="flex items-center gap-2 rounded-md pr-2 hover:bg-tint">
              <button
                type="button"
                onClick={() => {
                  onAttachSkill(s.id);
                  close();
                }}
                className="min-w-0 flex-1 rounded-md px-2 py-1.5 text-left"
              >
                <span className="block truncate text-sm">/{s.name}</span>
                <span className="block truncate text-xs text-dim">
                  {s.trigger_mode === "always" ? "Used in every message" : s.description}
                </span>
              </button>
              {s.trigger_mode === "always" && (
                <Switch
                  checked={s.enabled}
                  onChange={() => onToggleSkill(s)}
                  label={`Use ${s.name} in every message`}
                />
              )}
            </div>
          ))}
          <Button variant="ghost" className="mt-1 w-full" onClick={onManageSkills}>
            {skills.length === 0 ? "Create a skill" : "Manage skills"}
          </Button>
        </div>
      )}
    </Popover>
  );
}
