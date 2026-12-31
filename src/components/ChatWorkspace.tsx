import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  Check,
  Copy,
  FolderOpen,
  PanelLeft,
  Pencil,
  Plus,
  Square,
  X,
} from "lucide-react";
import { ChatMessage, SessionRow } from "../db/chat";
import { CustomTool } from "../db/customTools";
import { McpToolInfo } from "../db/mcp";
import { Persona } from "../db/personas";
import { Skill } from "../db/skills";
import { ReasoningBudgetPreset } from "../lib/chatStream";
import { RouterModel } from "../lib/modelsApi";
import { AgentChange } from "../lib/agentChanges";
import { ChangesMenu } from "./ChangesMenu";
import { SkillsMenu, ThinkingMenu, ToolsMenu } from "./ComposerMenus";
import { ContextMeter } from "./ContextMeter";
import { MarkdownContent } from "./MarkdownContent";
import { ModelPicker } from "./ModelPicker";
import { LlamaStatus } from "./ServerBar";
import { ToolCard, ToolExecutionCard } from "./ToolCard";
import {
  Button,
  DeleteButton,
  EmptyState,
  IconButton,
  ListItem,
  Notice,
  RowActions,
  SearchInput,
  useCopied,
} from "./ui";

type ChatWorkspaceProps = {
  sessions: SessionRow[];
  activeSessionId: string | null;
  messages: ChatMessage[];
  toolCards: ToolExecutionCard[];
  streamingText: string | null;
  thinkingText: string;
  isStreaming: boolean;
  chatError: string | null;
  draft: string;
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
  agentChanges: AgentChange[];
  skills: Skill[];
  attachedSkillIds: string[];
  serverStatus: LlamaStatus;
  serverBusy: boolean;
  isConfigDirty: boolean;
  onDraftChange: (value: string) => void;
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
  onUndoChange: (changeId: string) => Promise<void>;
  onClearChanges: () => void;
  onSetAgentRootPath: (path: string) => void;
  onDisableAllTools: () => void;
  onToggleSkill: (skill: Skill) => void;
  onAttachSkill: (skillId: string) => void;
  onDetachSkill: (skillId: string) => void;
  onManageSkills: () => void;
  onOpenSettings: () => void;
  onDismissError: () => void;
  onDismissToolCard: (cardId: string) => void;
  onApproveToolCall: (cardId: string) => void;
  onRejectToolCall: (cardId: string) => void;
  onEditMessage: (message: ChatMessage, newContent: string) => void;
  onStartServer: () => void;
  onSendMessage: (content: string) => void;
  onStopGeneration: () => void;
};

/** Newest first, split into the days people remember chats by. */
function groupSessions(sessions: SessionRow[]): Array<[string, SessionRow[]]> {
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  const daysAgo = (n: number) => new Date(today).setDate(today.getDate() - n);
  const groups: Array<[string, number]> = [
    ["Today", today.getTime()],
    ["Yesterday", daysAgo(1)],
    ["Last 7 days", daysAgo(7)],
    ["Older", -Infinity],
  ];
  const out = new Map<string, SessionRow[]>();
  for (const s of sessions) {
    const time = Date.parse(s.updated_at) || 0;
    const name = groups.find(([, from]) => time >= from)![0];
    out.set(name, [...(out.get(name) ?? []), s]);
  }
  return groups.flatMap(([name]) =>
    out.has(name) ? [[name, out.get(name)!] as [string, SessionRow[]]] : [],
  );
}

function formatMetrics(m: ChatMessage["metrics"]): string {
  if (!m) return "";
  return [
    typeof m.tokens_per_second === "number" && `${m.tokens_per_second.toFixed(1)} tokens/s`,
    typeof m.completion_tokens === "number" && `${m.completion_tokens} tokens`,
    typeof m.total_ms === "number" && `${(m.total_ms / 1000).toFixed(1)} s`,
  ]
    .filter(Boolean)
    .join(", ");
}

function Message({
  msg,
  canEdit,
  onEdit,
}: {
  msg: ChatMessage;
  canEdit: boolean;
  onEdit: (content: string) => void;
}) {
  const [editing, setEditing] = useState<string | null>(null);
  const [copied, copy] = useCopied();
  const isUser = msg.role === "user";

  if (editing !== null) {
    const save = () => {
      if (!canEdit || !editing.trim()) return;
      setEditing(null);
      onEdit(editing.trim());
    };
    return (
      <div className="space-y-2 rounded-lg border border-straw-ink bg-raised p-3">
        <textarea
          rows={Math.min(12, editing.split("\n").length + 1)}
          aria-label="Edit message"
          value={editing}
          autoFocus
          onChange={(e) => setEditing(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === "Escape") setEditing(null);
            if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) save();
          }}
          className="w-full resize-y bg-transparent outline-none"
        />
        <div className="flex items-center justify-end gap-2">
          <span className="mr-auto text-xs text-dim">Replies after this one are removed.</span>
          <Button variant="ghost" onClick={() => setEditing(null)}>
            Cancel
          </Button>
          <Button variant="primary" disabled={!canEdit || !editing.trim()} onClick={save}>
            Save and resend
          </Button>
        </div>
      </div>
    );
  }

  return (
    <article className={`group ${isUser ? "flex flex-col items-end" : ""}`}>
      <h3 className="sr-only">{isUser ? "You" : "Model"}</h3>
      {isUser ? (
        <div className="max-w-[85%] rounded-lg bg-tint px-3.5 py-2.5 text-[0.9688rem] leading-relaxed break-words whitespace-pre-wrap">
          {msg.content}
        </div>
      ) : (
        <MarkdownContent content={msg.content} />
      )}
      <div className="mt-1 flex min-h-8 items-center text-xs text-dim">
        <div className={`flex opacity-60 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 ${isUser ? "" : "-ml-2"}`}>
          <IconButton
            icon={copied ? Check : Copy}
            label={copied ? "Copied" : "Copy message"}
            onClick={() => copy(msg.content)}
          />
          {isUser && (
            <IconButton icon={Pencil} label="Edit message" onClick={() => setEditing(msg.content)} />
          )}
        </div>
        {!isUser && <span className="ml-1">{formatMetrics(msg.metrics)}</span>}
      </div>
    </article>
  );
}

export function ChatWorkspace(props: ChatWorkspaceProps) {
  const {
    sessions,
    activeSessionId,
    messages,
    toolCards,
    streamingText,
    thinkingText,
    isStreaming,
    serverStatus,
    isConfigDirty,
    activeModelId,
  } = props;
  const [listOpen, setListOpen] = useState(() => window.innerWidth >= 900);
  const [query, setQuery] = useState("");
  const [scrolledUp, setScrolledUp] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const stickRef = useRef(true);

  const ready = serverStatus === "running" && !isConfigDirty && Boolean(activeModelId);
  const waiting = toolCards.filter((c) => c.status === "pending").length;

  const groups = useMemo(
    () =>
      groupSessions(
        sessions.filter((s) => s.title.toLowerCase().includes(query.trim().toLowerCase())),
      ),
    [sessions, query],
  );

  // Follow new text only while the reader is already at the bottom
  useEffect(() => {
    const el = scrollRef.current;
    if (el && stickRef.current) el.scrollTop = el.scrollHeight;
  }, [messages, streamingText, thinkingText, toolCards]);

  // Opening the log or growing the composer must not hide the latest message
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const observer = new ResizeObserver(() => {
      if (stickRef.current) el.scrollTop = el.scrollHeight;
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    stickRef.current = true;
    setScrolledUp(false);
  }, [activeSessionId]);

  const jumpToEnd = () => {
    stickRef.current = true;
    setScrolledUp(false);
    const el = scrollRef.current;
    el?.scrollTo({ top: el.scrollHeight, behavior: "smooth" });
  };

  return (
    <div className="flex min-h-0 flex-1">
      {listOpen && (
        <aside className="flex w-52 shrink-0 flex-col bg-panel lg:w-64">
          <div className="space-y-2.5 p-3">
            <Button icon={Plus} className="w-full" onClick={props.onNewSession}>
              New chat
            </Button>
            <SearchInput value={query} onChange={setQuery} label="Search chats" />
          </div>
          <nav aria-label="Chats" className="min-h-0 flex-1 space-y-3 overflow-y-auto px-2 pb-3">
            {groups.length === 0 && (
              <p className="px-2 text-sm text-dim">
                {sessions.length === 0
                  ? "Your chats will be listed here."
                  : "No chat matches your search."}
              </p>
            )}
            {groups.map(([name, items]) => (
              <div key={name} className="space-y-0.5">
                <h2 className="px-2 py-1 text-xs text-dim">{name}</h2>
                {items.map((s) => (
                  <ListItem
                    key={s.id}
                    title={s.title}
                    selected={s.id === activeSessionId}
                    onSelect={() => props.onSelectSession(s.id)}
                    trailing={
                      <RowActions>
                        <DeleteButton
                          label={`Delete chat ${s.title}`}
                          onDelete={() => props.onDeleteSession(s.id)}
                        />
                      </RowActions>
                    }
                  />
                ))}
              </div>
            ))}
          </nav>
        </aside>
      )}

      <section className="flex min-h-0 min-w-0 flex-1 flex-col">
        <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line px-2">
          <IconButton
            icon={PanelLeft}
            label={listOpen ? "Hide chat list" : "Show chat list"}
            aria-expanded={listOpen}
            onClick={() => setListOpen(!listOpen)}
          />
          <div className="flex min-w-0 flex-1">
            <ModelPicker
              models={props.models}
              personas={props.personas}
              activePersonaId={props.activePersonaId}
              activeModelId={activeModelId}
              serverRunning={serverStatus === "running"}
              onSelect={props.onSelectModel}
              onSelectPersona={props.onSelectPersona}
              onRefresh={props.onRefreshModels}
              onLoadModel={props.onLoadModel}
              onUnloadModel={props.onUnloadModel}
            />
          </div>
          <ContextMeter
            ctxSize={props.ctxSize}
            systemPrompt={props.systemPrompt}
            messages={messages}
            streamingText={streamingText}
          />
        </header>

        <div className="relative min-h-0 flex-1">
          <div
            ref={scrollRef}
            onScroll={(e) => {
              const el = e.currentTarget;
              const atEnd = el.scrollHeight - el.scrollTop - el.clientHeight < 96;
              stickRef.current = atEnd;
              setScrolledUp(!atEnd);
            }}
            className="h-full overflow-y-auto px-5"
          >
            <div className="mx-auto max-w-[46rem] space-y-6 py-6">
              {messages.length === 0 && streamingText === null && (
                <ChatEmptyState {...props} />
              )}

              {messages.map((msg) => (
                <Message
                  key={msg.id}
                  msg={msg}
                  canEdit={ready}
                  onEdit={(content) => {
                    stickRef.current = true;
                    props.onEditMessage(msg, content);
                  }}
                />
              ))}

              {toolCards.length > 0 && (
                <div className="space-y-2">
                  {toolCards.map((card) => (
                    <ToolCard
                      key={card.id}
                      card={card}
                      onApprove={() => props.onApproveToolCall(card.id)}
                      onReject={() => props.onRejectToolCall(card.id)}
                      onDismiss={() => props.onDismissToolCard(card.id)}
                      onUndo={props.onUndoChange}
                    />
                  ))}
                  {waiting > 0 && toolCards.length > 1 && (
                    <p role="status" className="text-sm text-dim">
                      {waiting === 1
                        ? "The reply continues once you answer this."
                        : `The reply continues once you answer all ${waiting}.`}
                    </p>
                  )}
                </div>
              )}

              {streamingText !== null && (
                <div className="space-y-3" aria-busy="true">
                  {thinkingText && (
                    <details className="text-sm text-dim" open={!streamingText}>
                      <summary className="w-fit rounded">
                        {streamingText ? "Thought before answering" : "Thinking"}
                      </summary>
                      <p className="mt-2 max-h-56 overflow-y-auto rounded-md bg-panel p-3 whitespace-pre-wrap">
                        {thinkingText}
                      </p>
                    </details>
                  )}
                  {streamingText ? (
                    <MarkdownContent content={streamingText} />
                  ) : (
                    !thinkingText && (
                      <p role="status" className="heating text-sm text-dim">
                        Reading your message
                      </p>
                    )
                  )}
                </div>
              )}
            </div>
          </div>

          {scrolledUp && (
            <Button
              icon={ArrowDown}
              onClick={jumpToEnd}
              className="pop-in absolute bottom-3 left-1/2 -translate-x-1/2 shadow-pop"
            >
              {isStreaming ? "Follow the reply" : "Jump to latest"}
            </Button>
          )}
        </div>

        <Composer
          {...props}
          ready={ready}
          onSent={() => {
            stickRef.current = true;
            setScrolledUp(false);
          }}
        />
      </section>
    </div>
  );
}

function ChatEmptyState({
  serverStatus,
  serverBusy,
  activeModelId,
  onStartServer,
  onOpenSettings,
}: ChatWorkspaceProps) {
  if (serverStatus === "running") {
    return (
      <EmptyState title={activeModelId ? "What are you working on?" : "Choose a model"}>
        {activeModelId
          ? "Everything you type stays on this computer. Press Ctrl K at any time to switch models, personas or chats."
          : "Pick one from the menu at the top. It loads when you send your first message."}
      </EmptyState>
    );
  }
  if (serverStatus === "starting") {
    return (
      <EmptyState title="Starting the server">
        This usually takes a few seconds. Open the log at the bottom to follow along.
      </EmptyState>
    );
  }
  const failed = serverStatus === "error";
  return (
    <EmptyState
      title={failed ? "The server stopped with an error" : "Start the server to chat"}
      action={
        <>
          <Button variant="primary" disabled={serverBusy} onClick={onStartServer}>
            {failed ? "Try again" : "Start server"}
          </Button>
          <Button onClick={onOpenSettings}>Open settings</Button>
        </>
      }
    >
      {failed
        ? "The message at the bottom of the window says what happened, and the log has the details."
        : "llama-server runs your models on this computer. First time here? Check the program path and models folder in Settings."}
    </EmptyState>
  );
}

function Composer({
  draft,
  onDraftChange,
  skills,
  attachedSkillIds,
  agentModeEnabled,
  agentRootPath,
  agentChanges,
  chatError,
  isStreaming,
  serverStatus,
  isConfigDirty,
  activeModelId,
  ready,
  onSent,
  ...props
}: ChatWorkspaceProps & { ready: boolean; onSent: () => void }) {
  const inputRef = useRef<HTMLTextAreaElement | null>(null);
  const [slashIndex, setSlashIndex] = useState(0);
  const [slashClosed, setSlashClosed] = useState(false);

  // Grow with the text up to a third of the window
  useEffect(() => {
    const el = inputRef.current;
    if (!el) return;
    el.style.height = "auto";
    el.style.height = `${Math.min(el.scrollHeight, window.innerHeight / 3)}px`;
  }, [draft]);

  const slashMatches =
    !slashClosed && /^\/\S*$/.test(draft)
      ? skills.filter((s) => s.name.toLowerCase().includes(draft.slice(1).toLowerCase()))
      : [];
  const selected = Math.min(slashIndex, slashMatches.length - 1);

  const blocked =
    serverStatus !== "running"
      ? "Start the server to send messages."
      : isConfigDirty
        ? "Restart the server to apply your changed settings."
        : !activeModelId
          ? "Choose a model to send messages."
          : null;
  const canSend = ready && !isStreaming && draft.trim() !== "";

  const send = () => {
    if (!canSend) return;
    onSent();
    props.onSendMessage(draft.trim());
    onDraftChange("");
  };

  const attach = (id: string) => {
    props.onAttachSkill(id);
    onDraftChange("");
    setSlashIndex(0);
    inputRef.current?.focus();
  };

  return (
    <div className="shrink-0 px-5 pb-4">
      <div className="mx-auto max-w-[46rem] space-y-2">
        {chatError && (
          <Notice
            tone="bad"
            action={<IconButton icon={X} label="Dismiss error" onClick={props.onDismissError} />}
          >
            {chatError}
          </Notice>
        )}

        <div className="relative rounded-lg border border-line bg-well transition-colors focus-within:border-dim">
          {slashMatches.length > 0 && (
            <ul
              role="listbox"
              aria-label="Skills"
              className="pop-in absolute bottom-full left-0 z-40 mb-2 max-h-64 w-80 max-w-full overflow-y-auto rounded-lg border border-line bg-panel p-1.5 shadow-pop"
            >
              {slashMatches.map((s, i) => (
                <li
                  key={s.id}
                  role="option"
                  aria-selected={i === selected}
                  onMouseEnter={() => setSlashIndex(i)}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    attach(s.id);
                  }}
                  className={`cursor-pointer rounded-md px-2 py-1.5 ${i === selected ? "bg-raised" : ""}`}
                >
                  <div className="truncate text-sm">/{s.name}</div>
                  <div className="truncate text-xs text-dim">{s.description}</div>
                </li>
              ))}
            </ul>
          )}

          {(attachedSkillIds.length > 0 ||
            agentChanges.length > 0 ||
            (agentModeEnabled && agentRootPath.trim())) && (
            <div className="flex flex-wrap gap-1.5 px-2.5 pt-2.5">
              {agentModeEnabled && agentRootPath.trim() && (
                <Chip onRemove={props.onToggleAgentMode} removeLabel="Stop working in this folder">
                  <FolderOpen size={13} aria-hidden className="shrink-0" />
                  <span className="truncate" title={agentRootPath}>
                    {agentRootPath}
                  </span>
                </Chip>
              )}
              {agentChanges.length > 0 && (
                <ChangesMenu
                  changes={agentChanges}
                  onUndo={props.onUndoChange}
                  onClear={props.onClearChanges}
                />
              )}
              {attachedSkillIds.map((id) => {
                const skill = skills.find((s) => s.id === id);
                return (
                  skill && (
                    <Chip
                      key={id}
                      onRemove={() => props.onDetachSkill(id)}
                      removeLabel={`Remove skill ${skill.name}`}
                    >
                      <span className="truncate">/{skill.name}</span>
                    </Chip>
                  )
                );
              })}
            </div>
          )}

          <textarea
            ref={inputRef}
            rows={2}
            aria-label="Message"
            value={draft}
            onChange={(e) => {
              onDraftChange(e.target.value);
              setSlashIndex(0);
              setSlashClosed(false);
            }}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (slashMatches.length > 0) {
                if (e.key === "ArrowDown" || e.key === "ArrowUp") {
                  e.preventDefault();
                  const step = e.key === "ArrowDown" ? 1 : -1;
                  setSlashIndex((selected + step + slashMatches.length) % slashMatches.length);
                  return;
                }
                if (e.key === "Escape") {
                  setSlashClosed(true);
                  return;
                }
                if (e.key === "Tab" || (e.key === "Enter" && !e.shiftKey)) {
                  e.preventDefault();
                  attach(slashMatches[selected].id);
                  return;
                }
              }
              if (e.key === "Enter" && !e.shiftKey) {
                e.preventDefault();
                send();
              }
            }}
            placeholder="Message, or / for skills"
            className="block w-full resize-none bg-transparent px-3.5 pt-3 pb-1 text-[0.9688rem] leading-relaxed outline-none"
          />

          <div className="flex items-center gap-0.5 p-1.5">
            <ThinkingMenu value={props.reasoningBudget} onChange={props.onReasoningBudgetChange} />
            <ToolsMenu
              {...props}
              agentModeEnabled={agentModeEnabled}
              agentRootPath={agentRootPath}
            />
            <SkillsMenu
              skills={skills}
              onToggleSkill={props.onToggleSkill}
              onAttachSkill={props.onAttachSkill}
              onManageSkills={props.onManageSkills}
            />
            <span className="min-w-2 flex-1 truncate px-2 text-right text-xs text-dim">
              {blocked}
            </span>
            {isStreaming ? (
              <Button icon={Square} onClick={props.onStopGeneration}>
                Stop
              </Button>
            ) : (
              <Button variant="primary" icon={ArrowUp} disabled={!canSend} onClick={send}>
                Send
              </Button>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function Chip({
  children,
  onRemove,
  removeLabel,
}: {
  children: React.ReactNode;
  onRemove: () => void;
  removeLabel: string;
}) {
  return (
    <span className="inline-flex h-7 max-w-full min-w-0 items-center gap-1.5 rounded-md bg-straw-soft pr-0.5 pl-2 text-sm text-straw-ink">
      {children}
      <button
        type="button"
        aria-label={removeLabel}
        title={removeLabel}
        onClick={onRemove}
        className="flex h-6 w-6 shrink-0 items-center justify-center rounded hover:bg-ground/40"
      >
        <X size={13} aria-hidden />
      </button>
    </span>
  );
}
