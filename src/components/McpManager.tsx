import { useEffect, useMemo, useState } from "react";
import { Eye, EyeOff, Plus } from "lucide-react";
import {
  McpServer,
  McpServerInput,
  McpToolInfo,
  McpTransport,
} from "../db/mcp";
import { SelectMenu } from "./SelectMenu";
import {
  Button,
  DeleteButton,
  Dot,
  EmptyState,
  Field,
  IconButton,
  inputClass,
  ListItem,
  Notice,
  RowActions,
  Section,
  Split,
  Switch,
} from "./ui";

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
  { label: "Program on this computer (stdio)", value: "stdio" },
  { label: "Web address (Streamable HTTP)", value: "http" },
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

  const openServer = (server: McpServer) => {
    setFormError(null);
    const authHeader =
      server.headers.Authorization ?? server.headers.authorization ?? "";
    const bearerToken = authHeader.toLowerCase().startsWith("bearer ")
      ? authHeader.slice(7).trim()
      : "";
    const extraHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(server.headers)) {
      if (k.toLowerCase() !== "authorization" || !bearerToken) {
        extraHeaders[k] = v;
      }
    }

    setSelectedId(server.id);
    setDraft({
      mode: "edit",
      id: server.id,
      name: server.name,
      transport: server.transport,
      command: server.command,
      argsText: JSON.stringify(server.args, null, 2),
      envText: JSON.stringify(server.env, null, 2),
      url: server.url,
      bearerToken,
      headersText: JSON.stringify(extraHeaders, null, 2),
      enabled: server.enabled,
      auto_approve: [...server.auto_approve],
    });
  };

  // Keep the draft in step with saved servers, but never replace a new one being written
  useEffect(() => {
    if (draft?.mode === "create") return;
    const target = servers.find((s) => s.id === selectedId) ?? servers[0];
    if (target) openServer(target);
    else setDraft(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [servers]);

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
      setFormError("Give this server a name.");
      return null;
    }

    let args: string[] = [];
    if (draft.argsText.trim()) {
      try {
        const parsed = JSON.parse(draft.argsText) as unknown;
        if (!Array.isArray(parsed) || !parsed.every((v) => typeof v === "string")) {
          setFormError("Arguments must be a JSON list of text, like [\"-y\"].");
          return null;
        }
        args = parsed;
      } catch {
        setFormError("Arguments is not valid JSON. Check for missing quotes or commas.");
        return null;
      }
    }

    let env: Record<string, string> = {};
    if (draft.envText.trim()) {
      try {
        const parsed = JSON.parse(draft.envText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setFormError("Environment variables must be a JSON object, like {\"KEY\": \"value\"}.");
          return null;
        }
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          env[k] = String(v);
        }
      } catch {
        setFormError("Environment variables is not valid JSON. Check for missing quotes or commas.");
        return null;
      }
    }

    let headers: Record<string, string> = {};
    if (draft.headersText.trim()) {
      try {
        const parsed = JSON.parse(draft.headersText) as unknown;
        if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
          setFormError("Extra headers must be a JSON object, like {\"X-Key\": \"value\"}.");
          return null;
        }
        for (const [k, v] of Object.entries(parsed as Record<string, unknown>)) {
          headers[k] = String(v);
        }
      } catch {
        setFormError("Extra headers is not valid JSON. Check for missing quotes or commas.");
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
        openServer(created);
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

  const cancelNew = () => {
    const back = servers.find((s) => s.id === selectedId) ?? servers[0];
    if (back) openServer(back);
    else setDraft(null);
  };

  const jsonArea = (
    id: string,
    label: string,
    key: "argsText" | "envText" | "headersText",
    placeholder: string,
  ) =>
    draft && (
      <Field label={label} htmlFor={id}>
        <textarea
          id={id}
          rows={5}
          spellCheck={false}
          value={draft[key]}
          onChange={(e) => setDraft({ ...draft, [key]: e.target.value })}
          placeholder={placeholder}
          className={`${inputClass} py-2 font-mono`}
        />
      </Field>
    );

  return (
    <Split
      title="MCP servers"
      search={search}
      onSearch={setSearch}
      actions={
        <Button icon={Plus} className="w-full" onClick={openNew}>
          New server
        </Button>
      }
      list={
        filtered.length === 0 ? (
          <p className="px-2 text-sm text-dim">
            {servers.length === 0
              ? "Your servers will be listed here."
              : "No server matches your search."}
          </p>
        ) : (
          filtered.map((s) => {
            const connected = connectedIds.has(s.id);
            const count = toolsByServer[s.id]?.length ?? 0;
            return (
              <ListItem
                key={s.id}
                title={s.name}
                leading={<Dot tone={connected ? "ok" : "off"} />}
                subtitle={
                  connected ? `${count} ${count === 1 ? "tool" : "tools"}` : "Not connected"
                }
                selected={draft?.mode === "edit" && draft.id === s.id}
                onSelect={() => openServer(s)}
                trailing={
                  <RowActions>
                    <DeleteButton
                      label={`Delete ${s.name}`}
                      onDelete={() => void onDelete(s.id)}
                    />
                  </RowActions>
                }
              />
            );
          })
        )
      }
    >
      {(error || formError) && <Notice tone="bad">{formError || error}</Notice>}

      {!draft ? (
        <EmptyState
          title="Give your models more tools"
          action={
            <Button variant="primary" onClick={openNew}>
              New server
            </Button>
          }
        >
          MCP servers connect the model to things like your files, GitHub or a database. You
          approve each tool call unless you say otherwise.
        </EmptyState>
      ) : (
        <>
          <div className="flex flex-wrap items-center gap-2">
            <input
              type="text"
              aria-label="Server name"
              value={draft.name}
              autoFocus={draft.mode === "create"}
              onChange={(e) => setDraft({ ...draft, name: e.target.value })}
              placeholder="Name this server"
              className="-ml-2 min-w-0 flex-1 basis-56 rounded-md border border-transparent bg-transparent px-2 py-1 text-xl font-semibold hover:border-line focus:border-straw-ink focus:outline-none"
            />
            {draft.mode === "create" && (
              <Button variant="ghost" onClick={cancelNew}>
                Cancel
              </Button>
            )}
            <Button
              variant={activeServer ? "secondary" : "primary"}
              disabled={saving}
              onClick={() => void handleSave()}
            >
              {saving ? "Saving" : savedBanner ? "Saved" : "Save"}
            </Button>
            {activeServer &&
              (isConnected ? (
                <Button onClick={() => void onDisconnect(activeServer.id)}>Disconnect</Button>
              ) : (
                <Button
                  variant="primary"
                  disabled={connecting}
                  onClick={() => void handleConnectClick()}
                >
                  {connecting ? "Connecting" : "Connect"}
                </Button>
              ))}
          </div>

          <Section title="Connection">
            <div className="space-y-5">
              <div className="grid items-end gap-5 @xl:grid-cols-2">
                <Field label="Type" htmlFor="mcp-transport">
                  <SelectMenu
                    id="mcp-transport"
                    value={draft.transport}
                    options={TRANSPORT_OPTIONS}
                    onChange={(v) =>
                      setDraft({ ...draft, transport: v === "http" ? "http" : "stdio" })
                    }
                  />
                </Field>
                <div className="flex h-9 items-center gap-3 text-sm">
                  <Switch
                    checked={draft.enabled}
                    onChange={() => setDraft({ ...draft, enabled: !draft.enabled })}
                    label="Offer its tools in chat"
                  />
                  Offer its tools in chat
                </div>
              </div>

              {draft.transport === "stdio" ? (
                <>
                  <Field label="Command" htmlFor="mcp-command">
                    <input
                      id="mcp-command"
                      type="text"
                      spellCheck={false}
                      value={draft.command}
                      onChange={(e) => setDraft({ ...draft, command: e.target.value })}
                      placeholder="npx or ~/.local/bin/my-mcp-server"
                      className={`${inputClass} h-9 font-mono`}
                    />
                  </Field>
                  <div className="grid gap-5 @xl:grid-cols-2">
                    {jsonArea(
                      "mcp-args",
                      "Arguments (JSON list)",
                      "argsText",
                      '["-y", "@modelcontextprotocol/server-filesystem", "~/Projects"]',
                    )}
                    {jsonArea(
                      "mcp-env",
                      "Environment variables (JSON)",
                      "envText",
                      '{"API_KEY": "..."}',
                    )}
                  </div>
                </>
              ) : (
                <>
                  <Field label="Web address" htmlFor="mcp-url">
                    <input
                      id="mcp-url"
                      type="text"
                      spellCheck={false}
                      value={draft.url}
                      onChange={(e) => setDraft({ ...draft, url: e.target.value })}
                      placeholder="https://coolify.example.com/mcp"
                      className={`${inputClass} h-9 font-mono`}
                    />
                  </Field>
                  <Field
                    label="Access token"
                    htmlFor="mcp-token"
                    hint="Optional. Sent as a Bearer token and stored unencrypted on this computer."
                  >
                    <div className="flex gap-2">
                      <input
                        id="mcp-token"
                        type={showToken ? "text" : "password"}
                        autoComplete="off"
                        spellCheck={false}
                        value={draft.bearerToken}
                        onChange={(e) => setDraft({ ...draft, bearerToken: e.target.value })}
                        className={`${inputClass} h-9 font-mono`}
                      />
                      <IconButton
                        icon={showToken ? EyeOff : Eye}
                        label={showToken ? "Hide token" : "Show token"}
                        className="h-9 w-9"
                        onClick={() => setShowToken((v) => !v)}
                      />
                    </div>
                  </Field>
                  {jsonArea(
                    "mcp-headers",
                    "Extra headers (JSON)",
                    "headersText",
                    '{"X-API-Key": "..."}',
                  )}
                </>
              )}
            </div>
          </Section>

          <Section
            title="Tools"
            description="Each call waits for your approval unless you let that tool run by itself."
          >
            {discoveredTools.length === 0 ? (
              <p className="text-sm text-dim">
                {isConnected
                  ? "This server offers no tools."
                  : draft.mode === "create"
                    ? "Save this server, then connect to see its tools."
                    : "Connect to see its tools."}
              </p>
            ) : (
              <div className="divide-y divide-line/60">
                {discoveredTools.map((tool) => {
                  const open = Boolean(expandedSchemas[tool.namespaced_name]);
                  return (
                    <div key={tool.namespaced_name} className="py-3">
                      <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                        <div className="min-w-0 flex-1 basis-52">
                          <div className="text-sm font-semibold break-words">{tool.name}</div>
                          {tool.description && (
                            <p className="line-clamp-3 text-xs text-dim">{tool.description}</p>
                          )}
                        </div>
                        <Button
                          variant="ghost"
                          aria-expanded={open}
                          onClick={() =>
                            setExpandedSchemas((prev) => ({
                              ...prev,
                              [tool.namespaced_name]: !open,
                            }))
                          }
                        >
                          {open ? "Hide inputs" : "Show inputs"}
                        </Button>
                        {activeServer && (
                          <div className="flex items-center gap-2 text-sm">
                            Run without asking
                            <Switch
                              checked={activeServer.auto_approve.includes(tool.name)}
                              onChange={() => void onToggleAutoApprove(activeServer, tool.name)}
                              label={`Run ${tool.name} without asking`}
                            />
                          </div>
                        )}
                      </div>
                      {open && (
                        <pre className="mt-2 max-h-60 overflow-auto rounded-md border border-line bg-well p-3 font-mono text-xs">
                          {JSON.stringify(tool.input_schema, null, 2)}
                        </pre>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </Section>
        </>
      )}
    </Split>
  );
}
