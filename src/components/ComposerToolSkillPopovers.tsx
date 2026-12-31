import { useEffect, useRef, useState } from "react";
import { CustomTool } from "../db/customTools";
import { McpToolInfo } from "../db/mcp";
import { Skill } from "../db/skills";
import { AGENT_TOOLS } from "../lib/agentTools";
import { BUILTIN_TOOLS } from "../lib/builtinTools";

type ToolsPopoverProps = {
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
  onDisableAll: () => void;
};

export function ToolsPopover({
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
  onDisableAll,
}: ToolsPopoverProps) {
  const [open, setOpen] = useState(false);
  const [folderInput, setFolderInput] = useState(agentRootPath);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setFolderInput(agentRootPath);
  }, [agentRootPath]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const activeMcpCount = mcpTools.filter(
    (t) => !disabledMcpToolNames.includes(t.namespaced_name),
  ).length;
  const activeCustomCount = customTools.filter((t) => t.enabled).length;
  const activeAgentCount =
    agentModeEnabled && agentRootPath.trim().length > 0 ? AGENT_TOOLS.length : 0;
  const activeCount =
    enabledBuiltinToolIds.length +
    activeCustomCount +
    activeMcpCount +
    activeAgentCount;

  const handleAttachFolder = () => {
    const trimmed = folderInput.trim();
    onSetAgentRootPath(trimmed);
    if (trimmed && !agentModeEnabled) {
      onToggleAgentMode();
    }
  };

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Enable or disable individual tools and Agent Mode"
        className={`inline-flex items-center gap-1.5 h-8 rounded-full border px-3 text-xs font-medium transition-all cursor-pointer active:scale-[0.97] shrink-0 ${
          activeCount > 0
            ? "border-[#7fdcb4]/35 bg-[#00513b]/70 text-[#9bf8cf] hover:bg-[#00513b]"
            : "border-[#3b4250]/80 bg-[#242a36] text-zinc-400 hover:bg-[#2d3442] hover:text-zinc-200"
        }`}
      >
        <span className="whitespace-nowrap">
          Tools: {activeCount > 0 ? activeCount : "Off"}
        </span>
      </button>

      {open && (
        <div className="glass-popover animate-popover-in absolute bottom-full left-0 mb-2 z-50 w-80 rounded-2xl p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Tools & Agent Mode
            </span>
            {activeCount > 0 && (
              <button
                type="button"
                onClick={onDisableAll}
                className="text-[10px] text-rose-300 hover:text-rose-200 cursor-pointer"
              >
                Disable all
              </button>
            )}
          </div>

          <div className="max-h-72 overflow-y-auto space-y-2.5 pr-0.5">
            {/* Agent Mode (Scoped Filesystem) */}
            <div className="rounded-xl border border-white/[0.08] bg-[#161a22] p-2.5 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-zinc-100">
                    Agent Mode (Files)
                  </div>
                  <div className="text-[10px] text-zinc-400">
                    Read/list auto; write/move/delete ask approval.
                  </div>
                </div>
                <button
                  type="button"
                  onClick={onToggleAgentMode}
                  className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[10px] font-medium cursor-pointer ${
                    agentModeEnabled
                      ? "border-[#7fdcb4]/35 bg-[#00513b] text-[#9bf8cf]"
                      : "border-white/10 bg-white/[0.04] text-zinc-400"
                  }`}
                >
                  {agentModeEnabled ? "On" : "Off"}
                </button>
              </div>
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={folderInput}
                  onChange={(e) => setFolderInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      handleAttachFolder();
                    }
                  }}
                  placeholder="~/Projects/my-folder"
                  className="flex-1 min-w-0 h-8 rounded-lg border border-[#3b4250] bg-[#101318] px-2.5 text-[11px] font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAttachFolder}
                  className="h-8 shrink-0 rounded-lg border border-[#7fdcb4]/30 bg-[#00513b]/80 px-2.5 text-[10px] font-semibold text-[#9bf8cf] hover:bg-[#00513b] cursor-pointer"
                >
                  Attach
                </button>
              </div>
            </div>

            {/* Direct Custom HTTP Tools */}
            {customTools.length > 0 && (
              <div className="space-y-1">
                <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 px-1">
                  Custom HTTP Tools
                </div>
                {customTools.map((tool) => (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onToggleCustomTool(tool)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs cursor-pointer transition-colors border ${
                      tool.enabled
                        ? "bg-[#00513b]/50 border-[#7fdcb4]/30 text-[#e9fff5]"
                        : "bg-transparent border-transparent text-zinc-300 hover:bg-[#242a36]/70"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-mono text-[11px] truncate">
                        {tool.namespaced_name}
                      </div>
                      <div className="text-[10px] text-zinc-500 truncate">
                        {tool.http_method} · {tool.description || tool.url_template}
                      </div>
                    </div>
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        tool.enabled ? "bg-[#7fdcb4]" : "bg-zinc-600"
                      }`}
                    />
                  </button>
                ))}
              </div>
            )}

            {/* Built-in Tools */}
            <div className="space-y-1 pt-1 border-t border-white/[0.08]">
              <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 px-1">
                Built-in
              </div>
              {BUILTIN_TOOLS.map((tool) => {
                const isOn = enabledBuiltinToolIds.includes(tool.id);
                return (
                  <button
                    key={tool.id}
                    type="button"
                    onClick={() => onToggleBuiltinTool(tool.id)}
                    className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs cursor-pointer transition-colors border ${
                      isOn
                        ? "bg-[#00513b]/50 border-[#7fdcb4]/30 text-[#e9fff5]"
                        : "bg-transparent border-transparent text-zinc-300 hover:bg-[#242a36]/70"
                    }`}
                  >
                    <div className="min-w-0">
                      <div className="font-medium truncate">{tool.label}</div>
                      <div className="text-[10px] font-mono text-zinc-500 truncate">
                        {tool.id}
                      </div>
                    </div>
                    <span
                      className={`h-2 w-2 rounded-full shrink-0 ${
                        isOn ? "bg-[#7fdcb4]" : "bg-zinc-600"
                      }`}
                    />
                  </button>
                );
              })}
            </div>

            {/* MCP Tools */}
            {mcpTools.length > 0 && (
              <div className="space-y-1 pt-1 border-t border-white/[0.08]">
                <div className="text-[10px] font-medium uppercase tracking-wider text-zinc-500 px-1">
                  MCP Tools
                </div>
                {mcpTools.map((tool) => {
                  const isOn = !disabledMcpToolNames.includes(
                    tool.namespaced_name,
                  );
                  return (
                    <button
                      key={tool.namespaced_name}
                      type="button"
                      onClick={() => onToggleMcpTool(tool.namespaced_name)}
                      className={`w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-1.5 text-left text-xs cursor-pointer transition-colors border ${
                        isOn
                          ? "bg-[#00513b]/50 border-[#7fdcb4]/30 text-[#e9fff5]"
                          : "bg-transparent border-transparent text-zinc-300 hover:bg-[#242a36]/70"
                      }`}
                    >
                      <div className="min-w-0">
                        <div className="font-mono text-[11px] truncate">
                          {tool.namespaced_name}
                        </div>
                        <div className="text-[10px] text-zinc-500 truncate">
                          {tool.server_name}
                        </div>
                      </div>
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          isOn ? "bg-[#7fdcb4]" : "bg-zinc-600"
                        }`}
                      />
                    </button>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

type SkillsPopoverProps = {
  skills: Skill[];
  onToggleSkill: (skill: Skill) => void;
  onAttachSkillSlash: (skill: Skill) => void;
};

export function SkillsPopover({
  skills,
  onToggleSkill,
  onAttachSkillSlash,
}: SkillsPopoverProps) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", onDown);
    return () => document.removeEventListener("mousedown", onDown);
  }, [open]);

  const activeCount = skills.filter(
    (s) => s.enabled && s.trigger_mode === "always",
  ).length;

  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        title="Toggle individual Skills or insert via /"
        className={`inline-flex items-center gap-1.5 h-8 rounded-full border px-3 text-xs font-medium transition-all cursor-pointer active:scale-[0.97] shrink-0 ${
          activeCount > 0
            ? "border-sky-400/35 bg-sky-500/15 text-sky-200 hover:bg-sky-500/20"
            : "border-[#3b4250]/80 bg-[#242a36] text-zinc-400 hover:bg-[#2d3442] hover:text-zinc-200"
        }`}
      >
        <span className="whitespace-nowrap">
          Skills{activeCount > 0 ? `: ${activeCount}` : ""}
        </span>
      </button>

      {open && (
        <div className="glass-popover animate-popover-in absolute bottom-full left-0 mb-2 z-50 w-72 rounded-2xl p-3 space-y-2">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              Skills (or type /)
            </span>
          </div>

          {skills.length === 0 ? (
            <p className="text-xs text-zinc-500 py-3 text-center">
              No skills yet. Add them in the Skills & Tools tab.
            </p>
          ) : (
            <div className="max-h-56 overflow-y-auto space-y-1 pr-0.5">
              {skills.map((skill) => {
                const isAlwaysOn = skill.enabled && skill.trigger_mode === "always";
                return (
                  <div
                    key={skill.id}
                    className={`flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 border transition-colors ${
                      isAlwaysOn
                        ? "bg-sky-500/12 border-sky-400/25"
                        : "bg-transparent border-transparent hover:bg-[#242a36]/70"
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onAttachSkillSlash(skill);
                        setOpen(false);
                      }}
                      className="flex-1 min-w-0 text-left cursor-pointer"
                      title="Attach to next message"
                    >
                      <div className="text-xs font-medium text-zinc-100 truncate">
                        /{skill.name}
                      </div>
                      <div className="text-[10px] text-zinc-500 truncate">
                        {skill.trigger_mode === "always"
                          ? "Always on"
                          : "Slash command"}
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onToggleSkill(skill)}
                      className={`shrink-0 rounded-full border px-2 py-0.5 text-[10px] font-medium cursor-pointer ${
                        skill.enabled
                          ? "border-[#7fdcb4]/35 bg-[#00513b] text-[#9bf8cf]"
                          : "border-white/10 bg-white/[0.04] text-zinc-500"
                      }`}
                    >
                      {skill.enabled ? "On" : "Off"}
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
