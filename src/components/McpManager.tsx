import { useEffect, useMemo, useState } from "react";
import {
  McpServer,
  McpServerInput,
  McpToolInfo,
  McpTransport,
} from "../db/mcp";
import { SelectMenu } from "./SelectMenu";

type McpManagerProps = {
  servers: McpServer[];
  toolsByServer: Record<string, McpToolInfo[]>;
  connectedIds: Set<string>;
  error: string | null;
  onCreate: (input: McpServerInput) => Promise<McpServer>;
  onUpdate: (id: string, input: McpServerInput) => Promise<void>;
  onDelete: (id: string) => Promise<void>;
  onConnect: (server: McpServer) => Promise<void>;
  onDisconnect: (id: string) => Promise<void>;
  onToggleAutoApprove: (server: McpServer, toolName: string) => Promise<void>;
};

type DraftState = {
  mode: "create" | "edit";
  id?: string;
  name: string;
  transport: McpTransport;
  command: string;
  argsText: string;
  envText: string;
  url: string;
  bearerToken: string;
  headersText: string;
  enabled: boolean;
  auto_approve: string[];
};

const TRANSPORT_OPTIONS = [
  { label: "stdio (local process)", value: "stdio" },
  { label: "http (Streamable HTTP)", value: "http" },
];

export function McpManager({
  servers,
  toolsByServer,
  connectedIds,
  error,
  onCreate,
  onUpdate,
  onDelete,
  onConnect,
  onDisconnect,
  onToggleAutoApprove,
}: McpManagerProps) {
  const [search, setSearch] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(
    servers[0]?.id ?? null,
  );
  const [draft, setDraft] = useState<DraftState | null>(null);
  const [saving, setSaving] = useState(false);
  const [connecting, setConnecting] = useState(false);
  const [showToken, setShowToken] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [savedBanner, setSavedBanner] = useState(false);
  const [expandedSchemas, setExpandedSchemas] = useState<Record<string, boolean>>({});

  useEffect(() => {
    if (draft?.mode === "create") return;
    const targetId = selectedId ?? servers[0]?.id ?? null;
    if (!targetId) {
      setDraft(null);
      return;
    }
    const found = servers.find((s) => s.id === targetId);
    if (found) {
      const authHeader =
        found.headers.Authorization ?? found.headers.authorization ?? "";
      const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const extraHeaders: Record<string, string> = {};
      for (const [k, v] of Object.entries(found.headers)) {
        if (k.toLowerCase() !== "authorization" || !bearerToken) {
          extraHeaders[k] = v;
        }
      }

      setSelectedId(found.id);
      setDraft({
        mode: "edit",
        id: found.id,
        name: found.name,
        transport: found.transport,
        command: found.command,
        argsText: JSON.stringify(found.args, null, 2),
        envText: JSON.stringify(found.env, null, 2),
        url: found.url,
        bearerToken,
        headersText: JSON.stringify(extraHeaders, null, 2),
        enabled: found.enabled,
        auto_approve: [...found.auto_approve],
      });
    } else if (servers.length > 0) {
      setSelectedId(servers[0].id);
    } else {
      setSelectedId(null);
      setDraft(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, servers]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (!q) return servers;
    return servers.filter(
      (s) =>
        s.name.toLowerCase().includes(q) ||
        s.command.toLowerCase().includes(q) ||
        s.url.toLowerCase().includes(q),
    );
  }, [servers, search]);

  const openNew = () => {
    setFormError(null);
    setSavedBanner(false);
    setDraft({
      mode: "create",
      name: "",
      transport: "stdio",
      command: "",
      argsText: "[]",
      envText: "{}",
      url: "",
      bearerToken: "",
      headersText: "{}",
      enabled: true,
      auto_approve: [],
    });
  };

  const parseDraftInput = (): McpServerInput | null => {
    if (!draft) return null;
    if (!draft.name.trim()) {
      setFormError("Server name is required.");
      return null;
    }

    let args: string[] = [];
    if (draft.argsText.trim()) {
      try {
        const parsed = JSON.parse(draft.argsText) as unknown;
        if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === "string")) {
          setFormError("Args must be a JSON array of strings.");
          return null;
        }
        args = parsed;
      } catch {
        setFormError("Invalid JSON in Args.");
        return null;
      }
    }

    let env: Record<string, string> = {};
    if (draft.envText.trim()) {
      try {
        const parsed = JSON.parse(draft.envText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setFormError("Env must be a JSON object.");
          return null;
        }
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          env[k] = String(v);
        }
      } catch {
        setFormError("Invalid JSON in Env.");
        return null;
      }
    }

    let headers: Record<string, string> = {};
    if (draft.headersText.trim()) {
      try {
        const parsed = JSON.parse(draft.headersText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setFormError("Custom Headers must be a JSON object.");
          return null;
        }
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          headers[k] = String(v);
        }
      } catch {
        setFormError("Invalid JSON in Custom Headers.");
        return null;
      }
    }
    if (draft.bearerToken.trim()) {
      headers.Authorization = `Bearer ${draft.bearerToken.trim()}`;
    }

    setFormError(null);
    return {
      name: draft.name,
      transport: draft.transport,
      command: draft.command,
      args,
      env,
      url: draft.url,
      headers,
      enabled: draft.enabled,
      auto_approve: draft.auto_approve,
    };
  };

  const handleSave = async () => {
    if (!draft) return;
    const input = parseDraftInput();
    if (!input) return;
    setSaving(true);
    try {
      if (draft.mode === "create") {
        const created = await onCreate(input);
        setSelectedId(created.id);
        setDraft({
          ...draft,
          mode: "edit",
          id: created.id,
        });
      } else if (draft.id) {
        await onUpdate(draft.id, input);
      }
      setSavedBanner(true);
      window.setTimeout(() => setSavedBanner(false), 1800);
    } finally {
      setSaving(false);
    }
  };

  const activeServer = draft?.id
    ? servers.find((s) => s.id === draft.id) ?? null
    : null;
  const isConnected = Boolean(activeServer && connectedIds.has(activeServer.id));
  const discoveredTools = activeServer ? toolsByServer[activeServer.id] ?? [] : [];

  const handleConnectClick = async () => {
    if (!activeServer) return;
    setConnecting(true);
    setFormError(null);
    try {
      await onConnect(activeServer);
    } catch (err) {
      setFormError(err instanceof Error ? err.message : String(err));
    } finally {
      setConnecting(false);
    }
  };

  return (
    <div className="flex-1 min-h-0 flex overflow-hidden">
      {/* Left Rail */}
      <aside className="w-80 shrink-0 h-full border-r border-white/10 bg-[#0c0e12] flex flex-col overflow-hidden">
        <div className="shrink-0 p-3.5 border-b border-white/10 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-semibold uppercase tracking-wider text-zinc-400">
              MCP Servers ({servers.length})
            </span>
          </div>

          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Search servers..."
            className="w-full rounded-lg border border-white/10 bg-black/40 px-2.5 py-1.5 text-xs text-zinc-100 placeholder:text-zinc-500 focus:border-emerald-400/50 focus:outline-none"
          />

          <button
            type="button"
            onClick={openNew}
            className="w-full rounded-lg bg-emerald-500/90 border border-emerald-400/30 px-2.5 py-1.5 text-xs font-semibold text-zinc-950 hover:bg-emerald-400 cursor-pointer transition-all active:scale-[0.97]"
          >
            + New Server
          </button>
        </div>

        <div className="flex-1 min-h-0 overflow-y-auto p-2.5 space-y-1.5">
          {filtered.length === 0 ? (
            <p className="text-xs text-zinc-500 px-2 py-4 text-center">
              {servers.length === 0
                ? "No MCP servers configured yet."
                : "No matching servers."}
            </p>
          ) : (
            filtered.map((server) => {
              const isSelected = draft?.mode === "edit" && draft.id === server.id;
              const connected = connectedIds.has(server.id);
              const toolCount = toolsByServer[server.id]?.length ?? 0;

              return (
                <div
                  key={server.id}
                  onClick={() => setSelectedId(server.id)}
                  className={`group rounded-xl p-3 border cursor-pointer transition-all ${
                    isSelected
                      ? "bg-white/[0.08] border-white/15 shadow-sm"
                      : "bg-white/[0.02] border-transparent hover:bg-white/[0.05] hover:border-white/[0.07]"
                  }`}
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span
                          className={`h-1.5 w-1.5 rounded-full shrink-0 ${
                            connected ? "bg-emerald-400" : "bg-zinc-600"
                          }`}
                          title={connected ? "Connected" : "Disconnected"}
                        />
                        <span className="text-xs font-semibold text-zinc-100 truncate">
                          {server.name}
                        </span>
                      </div>
                      <div className="mt-1.5 pl-3.5 flex items-center gap-1.5">
                        <span className="rounded bg-white/[0.06] border border-white/[0.08] px-1.5 py-0.5 text-[10px] font-mono text-sky-300 uppercase">
                          {server.transport}
                        </span>
                        {connected && (
                          <span className="text-[10px] font-mono text-emerald-300/90">
                            {toolCount} tool{toolCount === 1 ? "" : "s"}
                          </span>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        void onDelete(server.id);
                      }}
                      title="Delete server"
                      className="opacity-0 group-hover:opacity-100 rounded-md border border-rose-500/30 bg-rose-500/10 px-1.5 py-0.5 text-[10px] text-rose-300 hover:bg-rose-500/20 cursor-pointer transition-opacity shrink-0"
                    >
                      Del
                    </button>
                  </div>
                </div>
              );
            })
          )}
        </div>
      </aside>

      {/* Right Editor Pane */}
      <section className="flex-1 min-w-0 min-h-0 overflow-y-auto p-6">
        <div className="max-w-4xl mx-auto space-y-5">
          {(error || formError) && (
            <p className="rounded-xl border border-rose-400/25 bg-rose-500/10 px-4 py-2.5 text-xs font-mono text-rose-200 break-words">
              {formError || error}
            </p>
          )}

          {!draft ? (
            <div className="min-h-[360px] flex flex-col items-center justify-center text-center gap-2 rounded-2xl border border-white/10 bg-white/[0.03] p-8">
              <p className="text-sm font-medium text-zinc-200">
                Bring Your Own MCP Servers
              </p>
              <p className="text-xs text-zinc-500 max-w-sm">
                Connect local stdio or Streamable HTTP MCP servers, inspect
                their tool schemas, and approve tool calls inline during chat.
              </p>
            </div>
          ) : (
            <>
              {/* Header Bar */}
              <div className="rounded-2xl border border-white/10 bg-white/[0.04] p-4 flex flex-wrap items-center justify-between gap-3">
                <div className="flex-1 min-w-[180px] flex items-center gap-3">
                  <input
                    type="text"
                    value={draft.name}
                    onChange={(e) => setDraft({ ...draft, name: e.target.value })}
                    placeholder="Server name (e.g. filesystem)..."
                    className="flex-1 min-w-0 bg-transparent text-lg font-semibold text-zinc-50 placeholder:text-zinc-600 focus:outline-none border-b border-transparent focus:border-emerald-400/50 pb-0.5"
                  />
                  <span
                    className={`shrink-0 rounded-full border px-2.5 py-0.5 text-[11px] font-medium ${
                      isConnected
                        ? "border-emerald-400/25 bg-emerald-500/12 text-emerald-300"
                        : "border-white/10 bg-white/[0.05] text-zinc-400"
                    }`}
                  >
                    {isConnected ? "Connected" : "Disconnected"}
                  </span>
                </div>

                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSave()}
                    className="rounded-full bg-[#7fdcb4] px-4 py-1.5 text-xs font-semibold text-[#003828] hover:bg-[#9bf8cf] disabled:opacity-40 cursor-pointer transition-all active:scale-[0.97]"
                  >
                    {saving ? "Saving..." : savedBanner ? "Saved ✓" : "Save"}
                  </button>
                  {activeServer &&
                    (isConnected ? (
                      <button
                        type="button"
                        onClick={() => void onDisconnect(activeServer.id)}
                        className="rounded-lg bg-rose-500/85 border border-rose-400/30 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-rose-500 cursor-pointer transition-all active:scale-[0.97]"
                      >
                        Disconnect
                      </button>
                    ) : (
                      <button
                        type="button"
                        disabled={connecting}
                        onClick={() => void handleConnectClick()}
                        className="rounded-lg border border-white/15 bg-white/[0.1] px-3.5 py-1.5 text-xs font-semibold text-zinc-50 hover:bg-white/[0.16] disabled:opacity-40 cursor-pointer transition-all active:scale-[0.97]"
                      >
                        {connecting ? "Connecting..." : "Test Connection"}
                      </button>
                    ))}
                </div>
              </div>

              {/* Connection Config Card */}
              <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-4">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                  <div className="space-y-1.5">
                    <span className="text-xs font-medium text-zinc-300 block">
                      Transport
                    </span>
                    <SelectMenu
                      value={draft.transport}
                      options={TRANSPORT_OPTIONS}
                      onChange={(val) =>
                        setDraft({
                          ...draft,
                          transport: val === "http" ? "http" : "stdio",
                        })
                      }
                    />
                  </div>

                  <div className="flex items-end pb-1">
                    <label className="inline-flex items-center gap-2 text-xs text-zinc-200 cursor-pointer">
                      <input
                        type="checkbox"
                        checked={draft.enabled}
                        onChange={(e) =>
                          setDraft({ ...draft, enabled: e.target.checked })
                        }
                        className="h-4 w-4 rounded border-white/20 bg-[#0d1015] accent-emerald-400"
                      />
                      <span>Enabled for chat tool calls</span>
                    </label>
                  </div>
                </div>

                {draft.transport === "stdio" ? (
                  <div className="space-y-3.5">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-zinc-300">
                        Command (~ supported)
                      </span>
                      <input
                        type="text"
                        value={draft.command}
                        onChange={(e) =>
                          setDraft({ ...draft, command: e.target.value })
                        }
                        placeholder="npx or ~/.local/bin/my-mcp-server"
                        className="w-full h-9 rounded-lg border border-white/15 bg-[#0d1015] px-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/50 focus:outline-none"
                      />
                    </label>

                    <div className="grid grid-cols-1 md:grid-cols-2 gap-3.5">
                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-zinc-300">
                          Args (JSON array)
                        </span>
                        <textarea
                          rows={4}
                          value={draft.argsText}
                          onChange={(e) =>
                            setDraft({ ...draft, argsText: e.target.value })
                          }
                          placeholder='["-y", "@modelcontextprotocol/server-filesystem", "~/Projects"]'
                          className="w-full rounded-lg border border-white/15 bg-[#0d1015] p-2.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/50 focus:outline-none"
                        />
                      </label>

                      <label className="block space-y-1.5">
                        <span className="text-xs font-medium text-zinc-300">
                          Env (JSON object)
                        </span>
                        <textarea
                          rows={4}
                          value={draft.envText}
                          onChange={(e) =>
                            setDraft({ ...draft, envText: e.target.value })
                          }
                          placeholder='{"API_KEY": "..."}'
                          className="w-full rounded-lg border border-white/15 bg-[#0d1015] p-2.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-emerald-400/50 focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>
                ) : (
                  <div className="space-y-3.5">
                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-zinc-300">
                        Streamable HTTP Endpoint URL
                      </span>
                      <input
                        type="text"
                        value={draft.url}
                        onChange={(e) =>
                          setDraft({ ...draft, url: e.target.value })
                        }
                        placeholder="https://coolify.example.com/mcp"
                        className="w-full h-9 rounded-lg border border-white/15 bg-[#0d1015] px-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                      />
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-zinc-300">
                        Auth Token (Bearer) — optional (for Coolify, GitHub, etc.)
                      </span>
                      <div className="flex items-center gap-2">
                        <input
                          type={showToken ? "text" : "password"}
                          value={draft.bearerToken}
                          onChange={(e) =>
                            setDraft({ ...draft, bearerToken: e.target.value })
                          }
                          placeholder="Paste API token (sent as Authorization: Bearer ...)"
                          className="flex-1 h-9 rounded-lg border border-white/15 bg-[#0d1015] px-3 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                        />
                        <button
                          type="button"
                          onClick={() => setShowToken((v) => !v)}
                          className="h-9 rounded-lg border border-white/15 bg-[#242a36] px-3 text-xs text-zinc-300 hover:bg-[#2d3442] cursor-pointer shrink-0"
                        >
                          {showToken ? "Hide" : "Show"}
                        </button>
                      </div>
                    </label>

                    <label className="block space-y-1.5">
                      <span className="text-xs font-medium text-zinc-300">
                        Custom Headers (JSON object) — optional
                      </span>
                      <textarea
                        rows={3}
                        value={draft.headersText}
                        onChange={(e) =>
                          setDraft({ ...draft, headersText: e.target.value })
                        }
                        placeholder='{"X-API-Key": "..."}'
                        className="w-full rounded-lg border border-white/15 bg-[#0d1015] p-2.5 text-xs font-mono text-zinc-100 placeholder:text-zinc-600 focus:border-[#7fdcb4] focus:outline-none"
                      />
                    </label>
                  </div>
                )}
              </section>

              {/* Discovered Tools Card */}
              <section className="rounded-2xl border border-white/10 bg-white/[0.04] p-5 space-y-3">
                <div className="flex items-center justify-between border-b border-white/[0.08] pb-2">
                  <div>
                    <h2 className="text-sm font-semibold text-zinc-100">
                      Discovered Tools ({discoveredTools.length})
                    </h2>
                    <p className="text-xs text-zinc-400">
                      Tools are namespaced as{" "}
                      <code className="font-mono text-zinc-300">
                        {"<server_slug>__<tool>"}
                      </code>
                      . Unapproved tools always ask before running.
                    </p>
                  </div>
                </div>

                {discoveredTools.length === 0 ? (
                  <p className="text-xs text-zinc-500 py-2">
                    {isConnected
                      ? "This server exposed no tools."
                      : "Save and click Test Connection to discover tools."}
                  </p>
                ) : (
                  <div className="space-y-2">
                    {discoveredTools.map((tool) => {
                      const autoApproved = Boolean(
                        activeServer?.auto_approve.includes(tool.name),
                      );
                      const schemaOpen = Boolean(
                        expandedSchemas[tool.namespaced_name],
                      );
                      return (
                        <div
                          key={tool.namespaced_name}
                          className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3 space-y-2"
                        >
                          <div className="flex flex-wrap items-center justify-between gap-2">
                            <div className="min-w-0">
                              <code className="text-xs font-mono text-emerald-300">
                                {tool.namespaced_name}
                              </code>
                              {tool.description && (
                                <p className="text-[11px] text-zinc-400 mt-0.5">
                                  {tool.description}
                                </p>
                              )}
                            </div>

                            <div className="flex items-center gap-2 shrink-0">
                              <button
                                type="button"
                                onClick={() =>
                                  setExpandedSchemas((prev) => ({
                                    ...prev,
                                    [tool.namespaced_name]: !schemaOpen,
                                  }))
                                }
                                className="rounded-md border border-white/10 bg-white/[0.05] px-2 py-1 text-[10px] text-zinc-300 hover:bg-white/[0.1] cursor-pointer"
                              >
                                {schemaOpen ? "Hide Schema" : "Schema"}
                              </button>

                              {activeServer && (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void onToggleAutoApprove(
                                      activeServer,
                                      tool.name,
                                    )
                                  }
                                  className={`rounded-md border px-2 py-1 text-[10px] font-medium cursor-pointer transition-colors ${
                                    autoApproved
                                      ? "border-amber-400/30 bg-amber-500/15 text-amber-200"
                                      : "border-white/10 bg-white/[0.04] text-zinc-400 hover:text-zinc-200"
                                  }`}
                                >
                                  {autoApproved
                                    ? "Auto-Approve: ON"
                                    : "Require Approval"}
                                </button>
                              )}
                            </div>
                          </div>

                          {schemaOpen && (
                            <pre className="rounded-lg border border-white/[0.07] bg-black/45 p-2.5 text-[11px] font-mono text-zinc-300 overflow-x-auto max-h-48">
                              {JSON.stringify(tool.input_schema, null, 2)}
                            </pre>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </section>
            </>
          )}
        </div>
      </section>
    </div>
  );
}
