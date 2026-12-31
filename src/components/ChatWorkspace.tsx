import { useEffect, useRef, useState } from "react";
import { ChatMessage, SessionRow } from "../db/chat";
import { CustomTool } from "../db/customTools";
import { McpToolInfo } from "../db/mcp";
import { Persona } from "../db/personas";
import { Skill } from "../db/skills";
import { ReasoningBudgetPreset } from "../lib/chatStream";
import { RouterModel } from "../lib/modelsApi";
import {
  SkillsPopover,
  ToolsPopover,
} from "./ComposerToolSkillPopovers";
import { ContextRingPopover } from "./ContextRingPopover";
import { MarkdownContent } from "./MarkdownContent";
import { ModelSelectorPopover } from "./ModelSelectorPopover";
import { ThinkingBudgetPopover } from "./ThinkingBudgetPopover";

type LlamaStatus = "stopped" | "starting" | "running" | "error";

export type ToolExecutionCard = {
  id: string;
  namespacedName: string;
  serverName: string;
  argumentsJson: string;
  status: "pending" | "running" | "done" | "error" | "rejected";
  output?: string;
  durationMs?: number;
};

type ChatWorkspaceProps = {
  sessions: SessionRow[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  toolCards: ToolExecutionCard[];
  streamingText: string | null;
  isStreaming: boolean;
  chatError: string | null;
  personas: Persona[];
  activePersonaId: string | null;
  systemPrompt: string;
  ctxSize: number;
  models: RouterModel[];
  activeModelId: string | null;
  reasoningBudget: ReasoningBudgetPreset;
  enabledBuiltinToolIds: string[];
  customTools: CustomTool[];
  mcpTools: McpToolInfo[];
  disabledMcpToolNames: string[];
  agentModeEnabled: boolean;
  agentRootPath: string;
  skills: Skill[];
  attachedSkillIds: string[];
  serverStatus: LlamaStatus;
  serverPort: number;
  serverBusy: boolean;
  isConfigDirty: boolean;
  onSelectSession: (sessionId: string) => void;
  onNewSession: () => void;
  onDeleteSession: (sessionId: string) => void;
  onSelectPersona: (persona: Persona) => void;
  onSelectModel: (modelId: string) => void;
  onRefreshModels: () => void;
  onLoadModel: (modelId: string) => Promise<void>;
  onUnloadModel: (modelId: string) => Promise<void>;
  onReasoningBudgetChange: (preset: ReasoningBudgetPreset) => void;
  onToggleBuiltinTool: (toolId: string) => void;
  onToggleCustomTool: (tool: CustomTool) => void;
  onToggleMcpTool: (namespacedName: string) => void;
  onToggleAgentMode: () => void;
  onSetAgentRootPath: (path: string) => void;
  onDisableAllTools: () => void;
  onToggleSkill: (skill: Skill) => void;
  onAttachSkill: (skillId: string) => void;
  onDetachSkill: (skillId: string) => void;
  onDismissToolCard: (cardId: string) => void;
  onApproveToolCall: (cardId: string) => void;
  onRejectToolCall: (cardId: string) => void;
  onEditMessage: (message: ChatMessage, newContent: string) => void;
  onStartServer: () => void;
  onStopServer: () => void;
  onSendMessage: (content: string) => void;
  onStopGeneration: () => void;
};

function formatMetrics(metrics: ChatMessage["metrics"]): string | null {
  if (!metrics) return null;
  const parts: string[] = [];
  if (typeof metrics.total_ms === "number") {
    parts.push(`${(metrics.total_ms / 1000).toFixed(2)}s`);
  }
  if (typeof metrics.completion_tokens === "number") {
    parts.push(`${metrics.completion_tokens} tok`);
  }
  if (typeof metrics.tokens_per_second === "number") {
    parts.push(`${metrics.tokens_per_second.toFixed(1)} tok/s`);
  }
  return parts.length > 0 ? parts.join(" · ") : null;
}

export function ChatWorkspace({
  sessions,
  activeSessionId,
  messages,
  toolCards,
  streamingText,
  isStreaming,
  chatError,
  personas,
  activePersonaId,
  systemPrompt,
  ctxSize,
  models,
  activeModelId,
  reasoningBudget,
  enabledBuiltinToolIds,
  customTools,
  mcpTools,
  disabledMcpToolNames,
  agentModeEnabled,
  agentRootPath,
  skills,
  attachedSkillIds,
  serverStatus,
  serverPort,
  serverBusy,
  isConfigDirty,
  onSelectSession,
  onNewSession,
  onDeleteSession,
  onSelectPersona,
  onSelectModel,
  onRefreshModels,
  onLoadModel,
  onUnloadModel,
  onReasoningBudgetChange,
  onToggleBuiltinTool,
  onToggleCustomTool,
  onToggleMcpTool,
  onToggleAgentMode,
  onSetAgentRootPath,
  onDisableAllTools,
  onToggleSkill,
  onAttachSkill,
  onDetachSkill,
  onDismissToolCard,
  onApproveToolCall,
  onRejectToolCall,
  onEditMessage,
  onStartServer,
  onStopServer,
  onSendMessage,
  onStopGeneration,
}: ChatWorkspaceProps) {
  const [draft, setDraft] = useState("");
  const [railOpen, setRailOpen] = useState(true);
  const [expandedToolOutputs, setExpandedToolOutputs] = useState<
    Record<string, boolean>
  >({});
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editDraft, setEditDraft] = useState("");
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [isScrolledUp, setIsScrolledUp] = useState(false);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const stickToBottomRef = useRef(true);
  const endRef = useRef<HTMLDivElement | null>(null);

  const handleScroll = () => {
    const el = scrollContainerRef.current;
    if (!el) return;
    const distanceFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
    const nearBottom = distanceFromBottom < 96;
    stickToBottomRef.current = nearBottom;
    setIsScrolledUp(!nearBottom);
  };

  const scrollToBottom = (behavior: ScrollBehavior = "smooth") => {
    stickToBottomRef.current = true;
    setIsScrolledUp(false);
    endRef.current?.scrollIntoView({ behavior });
  };

  // Only auto-scroll when user is already near the bottom
  useEffect(() => {
    if (!stickToBottomRef.current) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    el.scrollTop = el.scrollHeight;
  }, [messages, streamingText, toolCards]);

  // Reset stickiness when switching sessions
  useEffect(() => {
    stickToBottomRef.current = true;
    setIsScrolledUp(false);
    setEditingId(null);
  }, [activeSessionId]);

  const handleCopyMessage = (id: string, content: string) => {
    void navigator.clipboard?.writeText(content).then(() => {
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((prev) => (prev === id ? null : prev)), 1400);
    });
  };

  const canSend =
    serverStatus === "running" &&
    !isConfigDirty &&
    Boolean(activeModelId) &&
    !isStreaming &&
    draft.trim().length > 0;

  const sendDisabledReason =
    serverStatus !== "running"
      ? `Server is ${serverStatus}. Start llama-server to chat.`
      : isConfigDirty
        ? "Server parameters changed — stop and restart server to apply."
        : !activeModelId
          ? "No model selected. Choose a model from the selector below before sending."
          : null;

  const handleSubmit = () => {
    if (!canSend) return;
    const text = draft.trim();
    setDraft("");
    stickToBottomRef.current = true;
    setIsScrolledUp(false);
    onSendMessage(text);
  };

  const statusPillClass =
    serverStatus === "running"
      ? "bg-emerald-500/12 text-emerald-300 border-emerald-400/20"
      : serverStatus === "starting"
        ? "bg-amber-500/12 text-amber-300 border-amber-400/20"
        : serverStatus === "error"
          ? "bg-rose-500/12 text-rose-300 border-rose-400/20"
          : "bg-white/[0.06] text-zinc-300 border-white/10";

  return (
    <div className="flex-1 min-h-0 w-full flex overflow-hidden">
      {/* Left sidebar (WORKSPACE) */}
      <aside
        className={`${
          railOpen ? "w-72 p-3.5" : "w-12 p-2"
        } shrink-0 h-full overflow-y-auto border-r border-white/10 bg-[#0c0e12] flex flex-col gap-3.5 transition-[width,padding] duration-200 ease-out`}
      >
        {railOpen ? (
          <>
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
                Workspace
              </span>
              <button
                type="button"
                onClick={() => setRailOpen(false)}
                title="Collapse sidebar"
                className="rounded-md px-1.5 py-0.5 text-sm text-zinc-400 hover:bg-white/[0.06] hover:text-zinc-100 cursor-pointer transition-colors"
              >
                ‹
              </button>
            </div>

            {/* Compact Server card */}
            <div className="glass-card rounded-xl p-3 space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-medium text-zinc-400">
                  Server
                </span>
                <span
                  className={`inline-flex items-center gap-1.5 rounded-full border px-2 py-0.5 text-[10px] font-medium capitalize shrink-0 ${statusPillClass}`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      serverStatus === "running"
                        ? "bg-emerald-400"
                        : serverStatus === "starting"
                          ? "bg-amber-400 animate-pulse"
                          : serverStatus === "error"
                            ? "bg-rose-400"
                            : "bg-zinc-400"
                    }`}
                  />
                  {serverStatus}
                </span>
              </div>
              <div className="flex items-center gap-2">
                {serverStatus === "running" || serverStatus === "starting" ? (
                  <button
                    type="button"
                    onClick={onStopServer}
                    className="flex-1 rounded-lg bg-rose-500/85 border border-rose-400/30 px-2.5 py-1.5 text-xs font-medium text-white hover:bg-rose-500 cursor-pointer transition-all active:scale-[0.98]"
                  >
                    Stop
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={onStartServer}
                    disabled={serverBusy}
                    className="flex-1 rounded-lg bg-emerald-500/90 border border-emerald-400/30 px-2.5 py-1.5 text-xs font-medium text-zinc-950 hover:bg-emerald-400 disabled:opacity-40 cursor-pointer transition-all active:scale-[0.98]"
                  >
                    Start
                  </button>
                )}
                <span className="text-[11px] font-mono text-zinc-500 shrink-0">
                  :{serverPort}
                </span>
              </div>
            </div>

            {/* Active Persona card */}
            <div className="glass-card rounded-xl p-3 space-y-1.5">
              <label
                htmlFor="chat-persona-select"
                className="text-[11px] font-medium text-zinc-400 block"
              >
                Active Persona
              </label>
              {personas.length === 0 ? (
                <p className="text-[11px] text-zinc-500">
                  No personas saved yet.
                </p>
              ) : (
                <select
                  id="chat-persona-select"
                  value={activePersonaId ?? ""}
                  onChange={(e) => {
                    const chosen = personas.find((p) => p.id === e.target.value);
                    if (chosen) onSelectPersona(chosen);
                  }}
                  className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-zinc-100 focus:border-emerald-400/50 focus:outline-none cursor-pointer"
                >
                  <option value="" disabled>
                    Select a Persona...
                  </option>
                  {personas.map((p) => (
                    <option key={p.id} value={p.id} className="bg-zinc-900">
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {/* Sessions list */}
            <div className="flex-1 flex flex-col min-h-0 gap-2 pt-1">
              <div className="flex items-center justify-between px-1">
                <span className="text-[11px] font-medium text-zinc-400">
                  Sessions
                </span>
                <button
                  type="button"
                  onClick={onNewSession}
                  className="rounded-md border border-white/10 bg-white/[0.06] px-2 py-0.5 text-[11px] font-medium text-zinc-200 hover:bg-white/[0.12] cursor-pointer transition-all active:scale-[0.97] shrink-0"
                >
                  + New
                </button>
              </div>

              <div className="flex-1 min-h-0 overflow-y-auto space-y-1 pr-0.5">
                {sessions.length === 0 ? (
                  <p className="text-xs text-zinc-500 px-1 py-2">
                    No sessions yet.
                  </p>
                ) : (
                  sessions.map((session) => {
                    const isActive = session.id === activeSessionId;
                    return (
                      <div
                        key={session.id}
                        className={`group flex items-center justify-between gap-1 rounded-xl px-2.5 py-2 text-xs transition-all border ${
                          isActive
                            ? "bg-white/[0.09] border-white/12 text-zinc-50 shadow-sm"
                            : "border-transparent text-zinc-400 hover:bg-white/[0.05] hover:text-zinc-200"
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => onSelectSession(session.id)}
                          className="flex-1 text-left truncate cursor-pointer"
                          title={session.title}
                        >
                          {session.title}
                        </button>
                        <button
                          type="button"
                          onClick={() => onDeleteSession(session.id)}
                          className="text-zinc-500 hover:text-rose-400 opacity-0 group-hover:opacity-100 px-1 cursor-pointer transition-opacity shrink-0"
                          aria-label={`Delete session ${session.title}`}
                        >
                          ×
                        </button>
                      </div>
                    );
                  })
                )}
              </div>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center gap-2 pt-1">
            <button
              type="button"
              onClick={() => setRailOpen(true)}
              title="Expand sidebar"
              className="h-8 w-8 rounded-lg border border-white/10 bg-white/[0.05] flex items-center justify-center text-zinc-300 hover:bg-white/[0.1] hover:text-white cursor-pointer transition-colors"
            >
              ›
            </button>
            <button
              type="button"
              onClick={onNewSession}
              title="New session"
              className="h-8 w-8 rounded-lg border border-white/10 bg-white/[0.05] flex items-center justify-center text-zinc-300 hover:bg-white/[0.1] hover:text-white cursor-pointer transition-colors"
            >
              +
            </button>
          </div>
        )}
      </aside>

      {/* Main column */}
      <section className="flex-1 min-w-0 min-h-0 h-full flex flex-col relative">
        {/* Message scroll container */}
        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          className="flex-1 min-h-0 overflow-y-auto px-6 py-6"
        >
          <div className="max-w-3xl mx-auto space-y-5">
            {messages.length === 0 && streamingText === null && (
              <div className="min-h-[340px] flex flex-col items-center justify-center text-center gap-2 animate-msg-in">
                <div className="h-10 w-10 rounded-2xl border border-emerald-400/20 bg-emerald-500/10 flex items-center justify-center mb-1">
                  <span className="h-2.5 w-2.5 rounded-full bg-emerald-400 shadow-[0_0_12px_rgba(52,211,153,0.8)]" />
                </div>
                <p className="text-sm font-medium text-zinc-200">
                  {serverStatus === "running"
                    ? activeModelId
                      ? "Ready when you are."
                      : "Select a model below to start."
                    : "Start llama-server to begin chatting."}
                </p>
                {activeModelId && serverStatus === "running" && (
                  <p className="text-xs font-mono text-zinc-500">
                    {activeModelId}
                  </p>
                )}
              </div>
            )}

            {messages.map((msg) => {
              const isUser = msg.role === "user";
              const metricsText = !isUser ? formatMetrics(msg.metrics) : null;
              const isEditing = editingId === msg.id;
              const isCopied = copiedId === msg.id;
              return (
                <div
                  key={msg.id}
                  className={`group flex flex-col animate-msg-in ${
                    isUser ? "items-end" : "items-start"
                  }`}
                >
                  {isUser ? (
                    isEditing ? (
                      <div className="w-full max-w-[75%] rounded-3xl border border-[#7fdcb4]/40 bg-[#1c212b] p-3.5 space-y-2.5">
                        <textarea
                          rows={3}
                          value={editDraft}
                          onChange={(e) => setEditDraft(e.target.value)}
                          autoFocus
                          className="w-full resize-y bg-transparent text-sm text-zinc-100 focus:outline-none"
                        />
                        <div className="flex items-center justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingId(null)}
                            className="rounded-full border border-white/10 px-3 py-1 text-xs text-zinc-300 hover:bg-white/[0.08] cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={!editDraft.trim() || serverStatus !== "running" || isConfigDirty || !activeModelId}
                            onClick={() => {
                              const next = editDraft.trim();
                              setEditingId(null);
                              stickToBottomRef.current = true;
                              onEditMessage(msg, next);
                            }}
                            className="rounded-full bg-[#7fdcb4] px-3.5 py-1 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] disabled:opacity-40 cursor-pointer"
                          >
                            Save & Resend
                          </button>
                        </div>
                      </div>
                    ) : (
                      <div className="max-w-[75%] rounded-3xl rounded-br-md bg-[#00513b] border border-[#7fdcb4]/20 px-4 py-2.5 text-sm leading-relaxed text-[#e9fff5] whitespace-pre-wrap break-words shadow-sm select-text">
                        {msg.content}
                      </div>
                    )
                  ) : (
                    <div className="max-w-[85%] rounded-3xl rounded-bl-md bg-[#1c212b] border border-white/[0.07] px-4 py-3 text-sm leading-relaxed select-text">
                      <MarkdownContent content={msg.content} />
                    </div>
                  )}

                  {!isEditing && (
                    <div
                      className={`mt-1 px-1 flex items-center gap-2 ${
                        isUser ? "flex-row-reverse" : "flex-row"
                      }`}
                    >
                      {metricsText && (
                        <span className="text-[11px] font-mono text-zinc-400">
                          {metricsText}
                        </span>
                      )}
                      <div className="flex items-center gap-1 opacity-70 group-hover:opacity-100 transition-opacity">
                        <button
                          type="button"
                          onClick={() => handleCopyMessage(msg.id, msg.content)}
                          className="rounded px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100 cursor-pointer"
                        >
                          {isCopied ? "Copied" : "Copy"}
                        </button>
                        {isUser && (
                          <button
                            type="button"
                            onClick={() => {
                              setEditingId(msg.id);
                              setEditDraft(msg.content);
                            }}
                            className="rounded px-1.5 py-0.5 text-[10px] text-zinc-400 hover:bg-white/[0.08] hover:text-zinc-100 cursor-pointer"
                          >
                            Edit
                          </button>
                        )}
                      </div>
                    </div>
                  )}
                </div>
              );
            })}

            {toolCards.map((card) => {
              const outputExpanded = Boolean(expandedToolOutputs[card.id]);
              return (
                <div
                  key={card.id}
                  className="max-w-[85%] rounded-2xl border border-white/[0.08] bg-[#161a22] px-3.5 py-2.5 space-y-2 animate-msg-in"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className={`h-2 w-2 rounded-full shrink-0 ${
                          card.status === "pending"
                            ? "bg-amber-300"
                            : card.status === "running"
                              ? "bg-sky-400 animate-pulse"
                              : card.status === "done"
                                ? "bg-[#7fdcb4]"
                                : "bg-rose-400"
                        }`}
                      />
                      <code className="text-xs font-mono text-zinc-200 truncate">
                        {card.namespacedName}
                      </code>
                      <span className="text-[10px] text-zinc-500">
                        {card.serverName}
                      </span>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <span className="text-[10px] font-mono uppercase text-zinc-400">
                        {card.status}
                        {typeof card.durationMs === "number"
                          ? ` · ${card.durationMs}ms`
                          : ""}
                      </span>
                      {card.output && (
                        <button
                          type="button"
                          onClick={() =>
                            setExpandedToolOutputs((prev) => ({
                              ...prev,
                              [card.id]: !outputExpanded,
                            }))
                          }
                          className="text-[10px] text-zinc-400 hover:text-zinc-100 cursor-pointer"
                        >
                          {outputExpanded ? "Hide ▴" : "Details ▾"}
                        </button>
                      )}
                      {card.status !== "pending" && card.status !== "running" && (
                        <button
                          type="button"
                          onClick={() => onDismissToolCard(card.id)}
                          title="Dismiss tool card"
                          className="text-xs text-zinc-500 hover:text-zinc-200 cursor-pointer px-1"
                        >
                          ×
                        </button>
                      )}
                    </div>
                  </div>

                  {card.status === "pending" && (
                    <>
                      <pre className="rounded-xl border border-white/[0.07] bg-[#101318] p-2.5 text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-36">
                        {card.argumentsJson || "{}"}
                      </pre>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          onClick={() => onApproveToolCall(card.id)}
                          className="rounded-full bg-[#7fdcb4] px-3.5 py-1 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] cursor-pointer transition-all active:scale-[0.97]"
                        >
                          Approve
                        </button>
                        <button
                          type="button"
                          onClick={() => onRejectToolCall(card.id)}
                          className="rounded-full border border-rose-400/30 bg-rose-500/15 px-3.5 py-1 text-xs font-medium text-rose-200 hover:bg-rose-500/25 cursor-pointer transition-all active:scale-[0.97]"
                        >
                          Reject
                        </button>
                      </div>
                    </>
                  )}

                  {outputExpanded && card.output && (
                    <div className="space-y-1.5 pt-1 border-t border-white/[0.06]">
                      <div className="text-[10px] font-mono text-zinc-500">
                        Args: {card.argumentsJson || "{}"}
                      </div>
                      <pre className="rounded-xl border border-white/[0.07] bg-[#101318] p-2.5 text-[11px] font-mono text-[#9bf8cf] overflow-x-auto max-h-48 whitespace-pre-wrap break-words">
                        {card.output}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}

            {streamingText !== null && (
              <div className="flex flex-col items-start animate-msg-in">
                <div className="max-w-[85%] rounded-2xl rounded-bl-sm bg-white/[0.04] border border-white/10 px-4 py-3 text-sm leading-relaxed">
                  {streamingText ? (
                    <MarkdownContent content={streamingText} />
                  ) : (
                    <div className="flex items-center gap-1.5 py-1">
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                      <span className="typing-dot" />
                    </div>
                  )}
                </div>
              </div>
            )}

            <div ref={endRef} />
          </div>
        </div>

        {/* Jump to bottom pill when user scrolls up */}
        {isScrolledUp && (
          <div className="absolute bottom-36 left-1/2 -translate-x-1/2 z-30">
            <button
              type="button"
              onClick={() => scrollToBottom("smooth")}
              className="glass-popover rounded-full px-3.5 py-1.5 text-xs font-medium text-zinc-100 hover:bg-white/15 cursor-pointer flex items-center gap-1.5 transition-all animate-popover-in"
            >
              <span>↓ Jump to bottom</span>
              {isStreaming && (
                <span className="h-1.5 w-1.5 rounded-full bg-emerald-400 animate-pulse" />
              )}
            </button>
          </div>
        )}

        {/* Composer wrapper */}
        <div className="shrink-0 border-t border-white/[0.07] bg-[#101318] px-6 py-3.5 relative z-20">
          <div className="max-w-3xl mx-auto space-y-2">
            {chatError && (
              <div className="rounded-2xl border border-rose-400/25 bg-rose-500/10 px-4 py-2 text-xs font-mono text-rose-200 break-words animate-msg-in">
                {chatError}
              </div>
            )}

            <div className="glass-composer rounded-3xl px-3.5 py-2.5 space-y-2 relative">
              {/* Slash command (/) autocomplete popover */}
              {draft.startsWith("/") && !draft.includes(" ") && skills.length > 0 && (
                <div className="glass-popover animate-popover-in absolute bottom-full left-0 mb-2 z-50 w-80 rounded-2xl p-2 space-y-1">
                  <div className="px-2 py-0.5 text-[10px] font-semibold uppercase tracking-wider text-zinc-400">
                    Slash Skills
                  </div>
                  {skills
                    .filter((s) =>
                      s.name
                        .toLowerCase()
                        .includes(draft.slice(1).toLowerCase()),
                    )
                    .map((skill) => (
                      <button
                        key={skill.id}
                        type="button"
                        onClick={() => {
                          onAttachSkill(skill.id);
                          setDraft("");
                        }}
                        className="w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 text-left hover:bg-[#242a36] cursor-pointer transition-colors"
                      >
                        <div className="min-w-0">
                          <div className="text-xs font-mono text-[#9bf8cf] truncate">
                            /{skill.name}
                          </div>
                          {skill.description && (
                            <div className="text-[10px] text-zinc-400 truncate">
                              {skill.description}
                            </div>
                          )}
                        </div>
                        <span className="text-[10px] text-zinc-500 shrink-0">
                          Attach
                        </span>
                      </button>
                    ))}
                </div>
              )}

              {/* Attached slash skill & Agent folder chips */}
              {(attachedSkillIds.length > 0 || (agentModeEnabled && agentRootPath.trim())) && (
                <div className="flex flex-wrap items-center gap-1.5 px-1">
                  {agentModeEnabled && agentRootPath.trim() && (
                    <span className="inline-flex items-center gap-1.5 rounded-full border border-[#7fdcb4]/30 bg-[#00513b]/50 px-2.5 py-0.5 text-[11px] font-mono text-[#9bf8cf]">
                      <span>Agent: {agentRootPath}</span>
                      <button
                        type="button"
                        onClick={onToggleAgentMode}
                        className="text-[#7fdcb4] hover:text-white cursor-pointer"
                        aria-label="Disable Agent Mode"
                      >
                        ×
                      </button>
                    </span>
                  )}
                  {attachedSkillIds.map((id) => {
                    const sk = skills.find((s) => s.id === id);
                    if (!sk) return null;
                    return (
                      <span
                        key={id}
                        className="inline-flex items-center gap-1.5 rounded-full border border-sky-400/30 bg-sky-500/15 px-2.5 py-0.5 text-[11px] text-sky-200"
                      >
                        <span>/{sk.name}</span>
                        <button
                          type="button"
                          onClick={() => onDetachSkill(id)}
                          className="text-sky-300 hover:text-white cursor-pointer"
                          aria-label={`Remove skill ${sk.name}`}
                        >
                          ×
                        </button>
                      </span>
                    );
                  })}
                </div>
              )}

              {sendDisabledReason && (
                <p className="px-1.5 text-[11px] text-amber-300/90">
                  {sendDisabledReason}
                </p>
              )}

              <textarea
                rows={2}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    if (draft.startsWith("/") && !draft.includes(" ")) {
                      const match = skills.find((s) =>
                        s.name
                          .toLowerCase()
                          .includes(draft.slice(1).toLowerCase()),
                      );
                      if (match) {
                        onAttachSkill(match.id);
                        setDraft("");
                        return;
                      }
                    }
                    handleSubmit();
                  }
                }}
                placeholder="Ask anything... (type / for skills, Enter to send)"
                className="w-full resize-none bg-transparent px-2 py-1 text-sm text-zinc-100 placeholder:text-zinc-500 focus:outline-none"
              />

              <div className="flex items-center justify-between gap-2 pt-1.5 border-t border-white/[0.06]">
                <div className="flex items-center gap-1.5 min-w-0">
                  <ModelSelectorPopover
                    models={models}
                    personas={personas}
                    activePersonaId={activePersonaId}
                    activeModelId={activeModelId}
                    serverRunning={serverStatus === "running"}
                    onSelect={onSelectModel}
                    onSelectPersona={onSelectPersona}
                    onRefresh={onRefreshModels}
                    onLoadModel={onLoadModel}
                    onUnloadModel={onUnloadModel}
                  />

                  <ThinkingBudgetPopover
                    value={reasoningBudget}
                    onChange={onReasoningBudgetChange}
                  />

                  <ToolsPopover
                    enabledBuiltinToolIds={enabledBuiltinToolIds}
                    customTools={customTools}
                    mcpTools={mcpTools}
                    disabledMcpToolNames={disabledMcpToolNames}
                    agentModeEnabled={agentModeEnabled}
                    agentRootPath={agentRootPath}
                    onToggleBuiltinTool={onToggleBuiltinTool}
                    onToggleCustomTool={onToggleCustomTool}
                    onToggleMcpTool={onToggleMcpTool}
                    onToggleAgentMode={onToggleAgentMode}
                    onSetAgentRootPath={onSetAgentRootPath}
                    onDisableAll={onDisableAllTools}
                  />

                  <SkillsPopover
                    skills={skills}
                    onToggleSkill={onToggleSkill}
                    onAttachSkillSlash={(skill) => onAttachSkill(skill.id)}
                  />
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <ContextRingPopover
                    ctxSize={ctxSize}
                    systemPrompt={systemPrompt}
                    messages={messages}
                    streamingText={streamingText}
                  />

                  {isStreaming ? (
                    <button
                      type="button"
                      onClick={onStopGeneration}
                      className="rounded-full bg-rose-500/90 border border-rose-300/25 px-4 h-8 text-xs font-semibold text-white hover:bg-rose-400 cursor-pointer transition-all active:scale-[0.97] shrink-0 whitespace-nowrap"
                    >
                      Stop Generation
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSubmit}
                      disabled={!canSend}
                      className="rounded-full bg-[#7fdcb4] px-4 h-8 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] disabled:opacity-35 disabled:cursor-not-allowed cursor-pointer transition-all active:scale-[0.97] shrink-0 whitespace-nowrap"
                    >
                      Send
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        </div>
      </section>
    </div>
  );
}
