import { useEffect, useMemo, useState } from 'react';
import {
  Link,
  NavLink,
  Navigate,
  Route,
  Routes,
  useNavigate,
  useParams,
  useSearchParams,
} from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api, queryKeys } from './api.js';

const statusClass = (status) => `status status-${String(status ?? 'unknown').replaceAll('_', '-')}`;
const dateText = (date) => (date ? new Date(date).toLocaleString() : '—');
const shortId = (id) => (id ? `${String(id).slice(0, 8)}…` : '—');

function useNotice() {
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return undefined;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  return [notice, setNotice];
}

function useLiveUpdates(enabled) {
  const client = useQueryClient();
  const [connected, setConnected] = useState(false);
  useEffect(() => {
    if (!enabled) return undefined;
    const source = new EventSource('/api/stream', { withCredentials: true });
    source.onopen = () => setConnected(true);
    source.onerror = () => setConnected(false);
    const refresh = () => {
      client.invalidateQueries({ queryKey: queryKeys.events });
      client.invalidateQueries({ queryKey: ['event'] });
      client.invalidateQueries({ queryKey: queryKeys.deliveries });
      client.invalidateQueries({ queryKey: queryKeys.stats });
      client.invalidateQueries({ queryKey: queryKeys.sources });
    };
    source.addEventListener('event.created', refresh);
    source.addEventListener('delivery.updated', refresh);
    source.addEventListener('system.updated', () => client.invalidateQueries({ queryKey: queryKeys.system }));
    return () => source.close();
  }, [client, enabled]);
  return connected;
}

function useSystem() {
  return useQuery({ queryKey: queryKeys.system, queryFn: () => api('/api/system'), refetchInterval: 15000 });
}

function LiveEndpointPanel() {
  const { data } = useSystem();
  if (!data) return null;
  const { tunnel, github, traffic } = data;
  const githubSource = github.sourceId ? `/inbox?sourceId=${github.sourceId}` : '/inbox';
  return (
    <div className="panel live-panel">
      <div className="panel-heading"><div><h2>Live webhook endpoint</h2><p className="muted">How webhooks reach this Redrive right now</p></div><span className={statusClass(tunnel.status === 'online' ? 'succeeded' : tunnel.status === 'error' ? 'failed' : 'cancelled')}>{tunnel.status === 'online' ? 'public' : tunnel.status === 'error' ? 'tunnel error' : 'local only'}</span></div>
      <dl className="live-list">
        <div><dt>Public URL</dt><dd>{tunnel.status === 'online'
          ? <><code>{tunnel.url}/in/&lt;source-token&gt;</code><small>Only the webhook endpoint is public; this dashboard stays on your computer. Copy a full URL from Sources &amp; destinations.</small></>
          : tunnel.status === 'error' ? <span className="form-error">{tunnel.message}</span>
          : tunnel.status === 'starting' ? 'Opening tunnel…'
          : <span className="muted">Off. Add <code>NGROK_AUTHTOKEN</code> to <code>.env</code> and restart to receive webhooks from the internet.</span>}</dd></div>
        <div><dt>GitHub</dt><dd>{github.status === 'active'
          ? <>Webhook active on <a className="text-link" href={`https://github.com/${github.repo}`} target="_blank" rel="noreferrer">{github.repo}</a>. Push a commit, star the repo, or open an issue; it <Link className="text-link" to={githubSource}>appears in the Inbox</Link> within seconds.</>
          : github.status === 'error' ? <span className="form-error">{github.message}</span>
          : github.status === 'starting' ? 'Registering webhook…'
          : <span className="muted">Off. Set <code>GITHUB_TOKEN</code> and <code>GITHUB_REPO</code> to receive real GitHub events.</span>}</dd></div>
        <div><dt>Auto traffic</dt><dd>{traffic.status === 'running'
          ? <>A sample webhook every {traffic.seconds}s via the {traffic.target === 'public' ? 'public internet URL' : 'local API'} · {traffic.sent} sent</>
          : <span className="muted">Off. Set <code>DEMO_TRAFFIC_SECONDS</code> (for example, 10) to send sample webhooks automatically.</span>}</dd></div>
      </dl>
    </div>
  );
}

const simulationMessages = {
  valid: (results) => `Webhook captured (HTTP ${results[0].status}) and queued for delivery.`,
  tampered: (results) => `Tampered webhook rejected (HTTP ${results[0].status}) and stored for inspection.`,
  duplicate: (results) => `Sent twice: HTTP ${results[0].status}, then HTTP ${results[1]?.status}${results[1]?.duplicate ? ' marked as duplicate' : ''}.`,
};

function useSimulate(setNotice) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: ({ sourceId, kind }) => api(`/api/sources/${sourceId}/simulate`, { method: 'POST', body: { kind } }),
    onSuccess: async (result) => {
      setNotice(simulationMessages[result.kind](result.results));
      await client.invalidateQueries({ queryKey: queryKeys.events });
    },
    onError: (error) => setNotice(error.message),
  });
}

function ErrorState({ error, onRetry }) {
  return (
    <div className="empty error-state" role="alert">
      <strong>We couldn’t load this view.</strong>
      <p>{error?.message ?? 'Check that the API and MongoDB are running.'}</p>
      {error?.requestId && <small>Request ID: {error.requestId}</small>}
      {onRetry && <button className="button button-secondary" onClick={onRetry}>Try again</button>}
    </div>
  );
}

function LoginPage({ onLogin }) {
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const submit = async (event) => {
    event.preventDefault();
    setError('');
    setBusy(true);
    const form = new FormData(event.currentTarget);
    try {
      await onLogin({ email: form.get('email'), password: form.get('password') });
    } catch (reason) {
      setError(reason.message);
    } finally {
      setBusy(false);
    }
  };
  return (
    <main className="login-page">
      <div className="login-card">
        <Brand />
        <p className="eyebrow">OWNER ACCESS</p>
        <h1>Sign in to Redrive</h1>
        <p className="muted">Your webhook traffic, captured and accounted for.</p>
        <form className="form-stack" onSubmit={submit}>
          <label>Email<input name="email" type="email" autoComplete="username" required /></label>
          <label>Password<input name="password" type="password" autoComplete="current-password" required /></label>
          {error && <p className="form-error" role="alert">{error}</p>}
          <button className="button button-primary" disabled={busy}>{busy ? 'Signing in…' : 'Sign in'}</button>
        </form>
        <small className="muted">Use the owner account configured in your local environment.</small>
      </div>
    </main>
  );
}

function Brand() {
  return <Link className="brand" to="/inbox"><span className="brand-mark">R</span><span>redrive<span className="brand-dot">.</span></span></Link>;
}

function AppShell({ email, onLogout, children }) {
  const live = useLiveUpdates(true);
  const { data: system } = useSystem();
  const isPublic = system?.tunnel.status === 'online';
  return (
    <div className="app-shell">
      <aside className="sidebar">
        <Brand />
        <div className="workspace-label">WORKSPACE <span>LOCAL</span></div>
        <nav className="nav-list" aria-label="Main navigation">
          <NavLink to="/overview">Overview</NavLink>
          <NavLink to="/inbox">Inbox</NavLink>
          <NavLink to="/attention">Needs attention</NavLink>
          <NavLink to="/sources">Sources &amp; destinations</NavLink>
        </nav>
        <div className="sidebar-bottom">
          <div className="live-state"><i className={live ? 'live-dot' : 'live-dot offline'} />{live ? 'Live updates on' : 'Polling fallback'}</div>
          <div className="live-state"><i className={isPublic ? 'live-dot' : 'live-dot offline'} />{isPublic ? 'Public endpoint online' : 'Local only'}</div>
          <div className="account-row"><div className="avatar">{email?.[0]?.toUpperCase() ?? 'O'}</div><span className="account-email">{email}</span><button aria-label="Sign out" className="icon-button" onClick={onLogout}>↗</button></div>
        </div>
      </aside>
      <main className="main-content">{children}</main>
    </div>
  );
}

function PageHeader({ eyebrow, title, action, children }) {
  return <header className="page-header"><div><p className="eyebrow">{eyebrow}</p><h1>{title}</h1>{children}</div>{action}</header>;
}

function StatCard({ label, value, note }) {
  return <article className="stat-card"><span>{label}</span><strong>{value ?? '—'}</strong><small>{note}</small></article>;
}

function OverviewPage() {
  const query = useQuery({ queryKey: queryKeys.stats, queryFn: () => api('/api/stats/overview'), refetchInterval: 10000 });
  const stats = query.data;
  const statuses = stats?.deliveries ?? {};
  const maxHour = Math.max(1, ...(stats?.hourly ?? []).map((item) => item.count));
  return (
    <section>
      <PageHeader eyebrow="LAST 24 HOURS" title="Overview">
        <p className="muted">A clear view of what arrived and what your destinations did with it.</p>
      </PageHeader>
      {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} />}
      <LiveEndpointPanel />
      <div className="stats-grid">
        <StatCard label="Events captured" value={stats?.events} note="Across all sources" />
        <StatCard label="Delivered" value={statuses.succeeded ?? 0} note="Successful deliveries" />
        <StatCard label="Retrying" value={statuses.retrying ?? 0} note="Waiting for another attempt" />
        <StatCard label="Needs attention" value={statuses.dead ?? 0} note="Exhausted retry attempts" />
      </div>
      <div className="panel chart-panel">
        <div className="panel-heading"><div><h2>Incoming events</h2><p className="muted">Hourly volume over the last day</p></div><span className="quiet-tag">24H</span></div>
        <div className="bar-chart" aria-label="Hourly incoming event counts">
          {(stats?.hourly ?? []).map((item) => <div className="bar-wrap" key={String(item._id)} title={`${dateText(item._id)}: ${item.count}`}><div className="bar" style={{ height: `${Math.max(4, item.count / maxHour * 100)}%` }} /><small>{new Date(item._id).getHours().toString().padStart(2, '0')}</small></div>)}
          {!stats?.hourly?.length && <p className="muted empty-chart">No events recorded in this window yet.</p>}
        </div>
      </div>
      <div className="panel destinations-panel">
        <div className="panel-heading"><div><h2>Destinations</h2><p className="muted">Configured delivery targets</p></div><Link className="text-link" to="/sources">Manage sources →</Link></div>
        {stats?.destinations?.length ? <ul className="destination-list">{stats.destinations.map((destination) => <li key={destination.id}><span className="destination-icon">↗</span><strong>{destination.name}</strong><span className={destination.enabled ? 'enabled-label' : 'muted'}>{destination.enabled ? 'Enabled' : 'Paused'}</span></li>)}</ul> : <EmptyState title="No destinations yet" text="Add a source and destination to start receiving deliveries." />}
      </div>
    </section>
  );
}

function EmptyState({ title, text, action }) {
  return <div className="empty"><div className="empty-glyph">∅</div><strong>{title}</strong><p>{text}</p>{action}</div>;
}

function InboxPage({ setNotice }) {
  const [search, setSearch] = useSearchParams();
  const [sourceFilter, setSourceFilter] = useState(search.get('sourceId') ?? '');
  const [signatureFilter, setSignatureFilter] = useState(search.get('signature') ?? '');
  const sourcesQuery = useQuery({ queryKey: queryKeys.sources, queryFn: () => api('/api/sources') });
  const simulate = useSimulate(setNotice);
  const testSource = (sourcesQuery.data ?? []).find((source) => source.enabled && (!sourceFilter || source._id === sourceFilter));
  const params = new URLSearchParams();
  if (sourceFilter) params.set('sourceId', sourceFilter);
  if (signatureFilter) params.set('signature', signatureFilter);
  const query = useQuery({
    queryKey: [...queryKeys.events, sourceFilter, signatureFilter],
    queryFn: () => api(`/api/events?${params}`),
    refetchInterval: 5000,
  });
  useEffect(() => {
    const next = new URLSearchParams();
    if (sourceFilter) next.set('sourceId', sourceFilter);
    if (signatureFilter) next.set('signature', signatureFilter);
    setSearch(next, { replace: true });
  }, [sourceFilter, signatureFilter, setSearch]);
  return (
    <section>
      <PageHeader eyebrow="CAPTURED WEBHOOKS" title="Inbox" action={<div className="header-actions">{testSource && <button className="button button-primary" disabled={simulate.isPending} title={`Sends a real signed request to ${testSource.name}`} onClick={() => simulate.mutate({ sourceId: testSource._id, kind: 'valid' })}>{simulate.isPending ? 'Sending…' : 'Send test webhook'}</button>}<Link className="button button-secondary" to="/sources">Configure sources</Link></div>}>
        <p className="muted">Every request, the way it arrived. New webhooks appear here live — select one to inspect the full payload.</p>
      </PageHeader>
      <div className="toolbar">
        <label className="filter-label">Source<select value={sourceFilter} onChange={(event) => setSourceFilter(event.target.value)}><option value="">All sources</option>{(sourcesQuery.data ?? []).map((source) => <option value={source._id} key={source._id}>{source.name}</option>)}</select></label>
        <label className="filter-label">Signature<select value={signatureFilter} onChange={(event) => setSignatureFilter(event.target.value)}><option value="">All results</option><option value="verified">Verified</option><option value="failed">Failed</option><option value="not_configured">Not configured</option></select></label>
        <span className="toolbar-count">{query.data?.data?.length ?? 0} events</span>
      </div>
      {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} />}
      {query.isLoading ? <div className="panel skeleton-row" /> : query.data?.data?.length ? (
        <div className="panel table-panel"><table><thead><tr><th>Event</th><th>Source</th><th>Signature</th><th>Delivery</th><th>Received</th></tr></thead><tbody>
          {query.data.data.map((event) => <tr key={event._id} className={Date.now() - new Date(event.receivedAt).getTime() < 15000 ? 'fresh-row' : undefined}><td><Link className="event-link" to={`/events/${event._id}`}><strong>{event.method}</strong><code>{event.eventType ?? event.path}</code><small>{shortId(event._id)}</small>{event.duplicateOf && <span className="status status-duplicate">duplicate</span>}</Link></td><td>{sourcesQuery.data?.find((source) => source._id === event.sourceId)?.name ?? shortId(event.sourceId)}</td><td><span className={statusClass(event.signature.status)}>{event.signature.status.replaceAll('_', ' ')}</span></td><td><DeliverySummary summary={event.deliverySummary} /></td><td>{dateText(event.receivedAt)}</td></tr>)}
        </tbody></table></div>
      ) : <div className="panel"><EmptyState title="No webhooks captured" text="Send a test event or point a provider to one of your source URLs." action={<Link className="button button-secondary" to="/sources">Set up a source</Link>} /></div>}
    </section>
  );
}

function DeliverySummary({ summary }) {
  if (!summary?.count) return <span className="muted">No delivery</span>;
  const status = summary.statuses.includes('dead') ? 'dead' : summary.statuses.includes('retrying') ? 'retrying' : summary.statuses.includes('in_progress') ? 'in_progress' : summary.statuses.every((item) => item === 'succeeded') ? 'succeeded' : 'pending';
  return <span className={statusClass(status)}>{status.replaceAll('_', ' ')} · {summary.count}</span>;
}

function EventPage({ setNotice }) {
  const { id } = useParams();
  const client = useQueryClient();
  const query = useQuery({ queryKey: queryKeys.event(id), queryFn: () => api(`/api/events/${id}`) });
  const redrive = useMutation({
    mutationFn: () => api(`/api/events/${id}/redrive`, { method: 'POST', body: {} }),
    onSuccess: async () => {
      setNotice('Redrive queued.');
      await client.invalidateQueries({ queryKey: queryKeys.event(id) });
    },
  });
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  if (!query.data) return <div className="panel skeleton-row" />;
  const event = query.data;
  return (
    <section>
      <PageHeader eyebrow="EVENT DETAIL" title={<>{event.method} <code className="title-code">{event.eventType ?? event.path}</code></>} action={<button className="button button-secondary" onClick={() => navigator.clipboard.writeText(event.bodyText)}>Copy payload</button>}>
        <p className="muted">Received {dateText(event.receivedAt)} · {event.bodySize} bytes · {shortId(event._id)}</p>
      </PageHeader>
      <div className="detail-grid">
        <div className="panel">
          <div className="panel-heading"><div><h2>Request</h2><p className="muted">Captured as received</p></div><span className={statusClass(event.signature.status)}>{event.signature.status.replaceAll('_', ' ')}</span></div>
          {event.signature.reason && <p className="notice warning">{event.signature.reason}</p>}
          <h3 className="subheading">Headers</h3>
          <div className="kv-list">{event.headers.map((header, index) => <div key={`${header.name}-${index}`}><code>{header.name}</code><span>{header.value}</span></div>)}</div>
          <h3 className="subheading">Body</h3><pre className="payload">{prettyPayload(event.bodyText)}</pre>
        </div>
        <div className="panel">
          <div className="panel-heading"><div><h2>Deliveries</h2><p className="muted">Per-destination attempts</p></div>{event.signature.status !== 'failed' && <button className="button button-primary" disabled={redrive.isPending} onClick={() => redrive.mutate()}>Redrive all</button>}</div>
          {redrive.isError && <p className="form-error">{redrive.error.message}</p>}
          {event.deliveries.length ? event.deliveries.map((delivery) => <DeliveryCard key={delivery._id} delivery={delivery} eventId={id} setNotice={setNotice} />) : <EmptyState title="No deliveries" text="This event has no enabled destinations." />}
        </div>
      </div>
    </section>
  );
}

function prettyPayload(text) {
  try { return JSON.stringify(JSON.parse(text), null, 2); } catch { return text || '(empty body)'; }
}

function DeliveryCard({ delivery, eventId, setNotice }) {
  const client = useQueryClient();
  const action = useMutation({
    mutationFn: (name) => api(`/api/deliveries/${delivery._id}/${name}`, { method: 'POST', body: {} }),
    onSuccess: async (_data, name) => {
      setNotice(name === 'redrive' ? 'A new delivery was queued.' : `Delivery ${name.replace('-', ' ')} updated.`);
      await client.invalidateQueries({ queryKey: queryKeys.event(eventId) });
      await client.invalidateQueries({ queryKey: queryKeys.deliveries });
    },
  });
  return (
    <article className="delivery-card">
      <div className="delivery-top"><div><strong>{delivery.destinationId?.name ?? 'Destination'}</strong><small>{delivery.destinationId?.url}</small></div><span className={statusClass(delivery.status)}>{delivery.status.replaceAll('_', ' ')}</span></div>
      <div className="attempt-list">
        {(delivery.attempts ?? []).map((attempt) => <div className="attempt-row" key={attempt.number}><span className="attempt-number">#{attempt.number}</span><span>{attempt.outcome.replaceAll('_', ' ')}</span><span>{attempt.statusCode ?? attempt.error ?? '—'}</span><small>{dateText(attempt.startedAt)} · {attempt.durationMs} ms</small></div>)}
      </div>
      {delivery.status === 'retrying' && <p className="next-attempt">Next attempt {dateText(delivery.nextAttemptAt)}</p>}
      <div className="action-row">
        {delivery.status === 'dead' || delivery.status === 'cancelled' ? <button className="button button-secondary" onClick={() => action.mutate('redrive')}>Redrive</button> : null}
        {delivery.status === 'retrying' && <button className="button button-secondary" onClick={() => action.mutate('retry-now')}>Retry now</button>}
        {['pending', 'retrying'].includes(delivery.status) && <button className="button button-quiet" onClick={() => action.mutate('cancel')}>Cancel</button>}
        {action.isError && <span className="form-error">{action.error.message}</span>}
      </div>
    </article>
  );
}

function AttentionPage({ setNotice }) {
  const client = useQueryClient();
  const query = useQuery({
    queryKey: [...queryKeys.deliveries, 'attention'],
    queryFn: async () => {
      const [dead, retrying] = await Promise.all([
        api('/api/deliveries?status=dead&limit=100'),
        api('/api/deliveries?status=retrying&limit=100'),
      ]);
      return [...dead.data, ...retrying.data].sort((a, b) => new Date(b.createdAt) - new Date(a.createdAt));
    },
    refetchInterval: 5000,
  });
  const redriveAll = useMutation({
    mutationFn: async (destinationId) => api('/api/deliveries/redrive', { method: 'POST', body: { destinationId } }),
    onSuccess: async (result) => {
      setNotice(`${result.count} failed delivery${result.count === 1 ? '' : 'ies'} queued.`);
      await client.invalidateQueries({ queryKey: queryKeys.deliveries });
    },
  });
  const groups = useMemo(() => {
    const map = new Map();
    for (const delivery of query.data ?? []) {
      const key = delivery.destinationId?._id ?? delivery.destinationId;
      if (!map.has(key)) map.set(key, { name: delivery.destinationId?.name ?? 'Destination', id: key, items: [] });
      map.get(key).items.push(delivery);
    }
    return [...map.values()];
  }, [query.data]);
  return (
    <section>
      <PageHeader eyebrow="RECOVERY" title="Needs attention"><p className="muted">Retrying deliveries and exhausted attempts are collected here.</p></PageHeader>
      {query.isError && <ErrorState error={query.error} onRetry={() => query.refetch()} />}
      {groups.length ? groups.map((group) => <div className="panel attention-group" key={group.id}>
        <div className="panel-heading"><div><h2>{group.name}</h2><p className="muted">{group.items.length} delivery records</p></div><button className="button button-secondary" onClick={() => redriveAll.mutate(group.id)}>Redrive dead (max 100)</button></div>
        <div className="compact-list">{group.items.map((item) => <div key={item._id}><Link to={`/events/${item.eventId?._id ?? item.eventId}`}>{item.eventId?.method ?? 'Event'} · {shortId(item.eventId?._id ?? item.eventId)}</Link><span className={statusClass(item.status)}>{item.status}</span><span>{item.attemptCount}/{item.maxAttempts} attempts</span><span>{dateText(item.createdAt)}</span>{item.status === 'dead' && <button className="button button-quiet" onClick={() => api(`/api/deliveries/${item._id}/redrive`, { method: 'POST', body: {} }).then(() => setNotice('A new delivery was queued.')).then(() => client.invalidateQueries({ queryKey: queryKeys.deliveries })).catch((error) => setNotice(error.message))}>Redrive</button>}</div>)}</div>
      </div>) : !query.isLoading && <div className="panel"><EmptyState title="All clear" text="No deliveries need attention right now." /></div>}
    </section>
  );
}

function SourcesPage({ setNotice }) {
  const client = useQueryClient();
  const query = useQuery({ queryKey: queryKeys.sources, queryFn: () => api('/api/sources') });
  const [expanded, setExpanded] = useState('');
  const [showNew, setShowNew] = useState(false);
  const [formError, setFormError] = useState('');
  const [createdSecret, setCreatedSecret] = useState('');
  const createSource = useMutation({
    mutationFn: (body) => api('/api/sources', { method: 'POST', body }),
    onSuccess: async () => {
      setShowNew(false);
      setNotice('Source created.');
      await client.invalidateQueries({ queryKey: queryKeys.sources });
    },
    onError: (error) => setFormError(error.message),
  });
  const toggleSource = useMutation({
    mutationFn: ({ id, enabled }) => api(`/api/sources/${id}`, { method: 'PATCH', body: { enabled } }),
    onSuccess: async () => client.invalidateQueries({ queryKey: queryKeys.sources }),
  });
  const deleteSource = useMutation({
    mutationFn: (id) => api(`/api/sources/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setNotice('Source deleted.');
      await client.invalidateQueries({ queryKey: queryKeys.sources });
    },
  });
  const editSource = useMutation({
    mutationFn: ({ id, body }) => api(`/api/sources/${id}`, { method: 'PATCH', body }),
    onSuccess: async () => {
      setNotice('Source updated.');
      await client.invalidateQueries({ queryKey: queryKeys.sources });
    },
    onError: (error) => setNotice(error.message),
  });
  const createDestination = useMutation({
    mutationFn: ({ id, body }) => api(`/api/sources/${id}/destinations`, { method: 'POST', body }),
    onSuccess: async (created, variables) => {
      setCreatedSecret(created.signingSecret ?? '');
      setNotice('Destination created. Copy its signing secret now; it is only shown once.');
      await client.invalidateQueries({ queryKey: queryKeys.sources });
      setExpanded(variables.id);
    },
  });
  const editDestination = useMutation({
    mutationFn: ({ id, body }) => api(`/api/destinations/${id}`, { method: 'PATCH', body }),
    onSuccess: async () => {
      setNotice('Destination updated.');
      await client.invalidateQueries({ queryKey: queryKeys.sources });
    },
  });
  const testDestination = useMutation({
    mutationFn: (id) => api(`/api/destinations/${id}/test`, { method: 'POST', body: {} }),
    onSuccess: () => setNotice('Test delivery queued.'),
  });
  const simulate = useSimulate(setNotice);
  const { data: system } = useSystem();
  const publicBase = system?.tunnel.status === 'online' ? system.tunnel.url : null;
  const removeDestination = useMutation({
    mutationFn: (id) => api(`/api/destinations/${id}`, { method: 'DELETE' }),
    onSuccess: async () => {
      setNotice('Destination deleted.');
      await client.invalidateQueries({ queryKey: queryKeys.sources });
    },
  });
  if (query.isError) return <ErrorState error={query.error} onRetry={() => query.refetch()} />;
  return (
    <section>
      <PageHeader eyebrow="CONFIGURATION" title="Sources & destinations" action={<button className="button button-primary" onClick={() => { setShowNew((value) => !value); setFormError(''); }}>New source</button>}>
        <p className="muted">Sources receive provider webhooks. Destinations receive signed, retryable deliveries.</p>
      </PageHeader>
      {createdSecret && <div className="panel secret-notice"><div><strong>Copy this destination signing secret now</strong><code>{createdSecret}</code><small>It is not available from later API reads.</small></div><button className="button button-secondary" onClick={async () => { await navigator.clipboard.writeText(createdSecret); setCreatedSecret(''); setNotice('Signing secret copied.'); }}>Copy and dismiss</button></div>}
      {showNew && <SourceForm onCancel={() => setShowNew(false)} error={formError} onSubmit={(body) => createSource.mutate(body)} busy={createSource.isPending} />}
      {query.data?.length ? query.data.map((source) => <SourceCard key={source._id} source={source} publicBase={publicBase} expanded={expanded === source._id} onToggle={() => setExpanded(expanded === source._id ? '' : source._id)} onSourceToggle={(enabled) => toggleSource.mutate({ id: source._id, enabled })} onDelete={() => { if (window.confirm('Delete this source? Sources with captured events cannot be deleted.')) deleteSource.mutate(source._id); }} onEditSource={(body) => editSource.mutate({ id: source._id, body })} onAddDestination={(body) => createDestination.mutate({ id: source._id, body })} onEditDestination={(id, body) => editDestination.mutate({ id, body })} onTest={(id) => testDestination.mutate(id)} onSimulate={(kind) => simulate.mutate({ sourceId: source._id, kind })} simulating={simulate.isPending} onDeleteDestination={(id) => { if (window.confirm('Delete this destination? Pending deliveries will be cancelled.')) removeDestination.mutate(id); }} />) : !showNew && <div className="panel"><EmptyState title="No sources configured" text="Create a source to get a unique URL for incoming webhooks." action={<button className="button button-primary" onClick={() => setShowNew(true)}>Create source</button>} /></div>}
    </section>
  );
}

function SourceForm({ onSubmit, onCancel, error, busy }) {
  const [scheme, setScheme] = useState('hmac-sha256-hex');
  const submit = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      name: data.get('name'),
      verification: {
        scheme,
        ...(scheme !== 'none' ? { secret: data.get('secret') } : {}),
      },
      dedupeHeader: data.get('dedupeHeader') || undefined,
    });
  };
  return <form className="panel form-panel" onSubmit={submit}><div className="panel-heading"><h2>Create source</h2><button className="button button-quiet" type="button" onClick={onCancel}>Close</button></div>
    <div className="form-grid"><label>Source name<input name="name" minLength="2" maxLength="60" required /></label><label>Signature scheme<select value={scheme} onChange={(event) => setScheme(event.target.value)}><option value="hmac-sha256-hex">HMAC SHA-256 (hex)</option><option value="standard-webhooks">Standard Webhooks</option><option value="none">No verification</option></select></label>
      {scheme !== 'none' && <label>Signing secret<input name="secret" type="password" minLength="16" required /><small>Stored by the local app; never returned in API reads.</small></label>}
      <label>Deduplication header<input name="dedupeHeader" placeholder="x-github-delivery" /></label></div>
    {error && <p className="form-error">{error}</p>}<div className="action-row"><button disabled={busy} className="button button-primary">{busy ? 'Creating…' : 'Create source'}</button></div>
  </form>;
}

function SourceCard({ source, publicBase, expanded, onToggle, onSourceToggle, onDelete, onEditSource, onAddDestination, onEditDestination, onTest, onSimulate, simulating, onDeleteDestination }) {
  const [showForm, setShowForm] = useState(false);
  const [showEdit, setShowEdit] = useState(false);
  const [copied, setCopied] = useState(false);
  const url = `${publicBase ?? window.location.origin}${source.ingestUrl}`;
  const copy = async () => {
    await navigator.clipboard.writeText(url);
    setCopied(true);
    setTimeout(() => setCopied(false), 1800);
  };
  return <article className="panel source-card">
    <div className="source-heading"><button className="source-expand" aria-expanded={expanded} onClick={onToggle}><span className="expand-icon">{expanded ? '−' : '+'}</span><span><strong>{source.name}</strong><small>{source.enabled ? 'Enabled' : 'Disabled'} · {source.verification.scheme.replaceAll('-', ' ')}</small></span></button><div className="source-actions"><button className="button button-quiet" onClick={() => setShowEdit((value) => !value)}>Edit</button><button className="button button-quiet" onClick={() => onSourceToggle(!source.enabled)}>{source.enabled ? 'Disable' : 'Enable'}</button><button className="button button-quiet danger-text" onClick={() => onDelete()}>Delete</button></div></div>
    <div className="ingest-url"><code>{url}</code><button className="button button-secondary" onClick={copy}>{copied ? 'Copied' : 'Copy URL'}</button></div>
    {source.enabled && <div className="simulate-row"><span className="muted">Send a real webhook to this URL:</span><button className="button button-secondary" disabled={simulating} onClick={() => onSimulate('valid')}>{source.verification.scheme === 'none' ? 'Test webhook' : 'Signed webhook'}</button>{source.verification.scheme !== 'none' && <button className="button button-quiet" disabled={simulating} onClick={() => onSimulate('tampered')}>Tampered signature</button>}{source.dedupeHeader && <button className="button button-quiet" disabled={simulating} onClick={() => onSimulate('duplicate')}>Duplicate delivery</button>}</div>}
    {showEdit && <SourceEditForm source={source} onCancel={() => setShowEdit(false)} onSubmit={(body) => { onEditSource(body); setShowEdit(false); }} />}
    {expanded && <div className="source-expanded">
      <div className="panel-heading"><div><h3>Destinations</h3><p className="muted">Forwarding targets for this source</p></div><button className="button button-secondary" onClick={() => setShowForm((value) => !value)}>Add destination</button></div>
      {source.destinations?.length ? source.destinations.map((destination) => <DestinationRow key={destination._id} destination={destination} onEdit={onEditDestination} onTest={onTest} onDelete={onDeleteDestination} />) : <p className="muted">No destination yet. Events will be stored but not forwarded.</p>}
      {showForm && <DestinationForm onCancel={() => setShowForm(false)} onSubmit={(body) => { onAddDestination(body); setShowForm(false); }} />}
      <div className="curl-block"><strong>Send your own event</strong>{source.verification.scheme === 'none'
        ? <pre>{`curl -X POST "${url}" -H "content-type: application/json" -d "{\\"type\\":\\"demo.event\\"}"`}</pre>
        : <p className="muted">Requests must be signed with this source’s secret ({source.verification.scheme === 'hmac-sha256-hex' ? 'x-hub-signature-256: sha256=HMAC_HEX(body)' : 'Standard Webhooks headers'}). Point a provider such as GitHub at this URL with the same secret, or use the buttons above.</p>}</div>
    </div>}
  </article>;
}

function DestinationForm({ onSubmit, onCancel }) {
  const submit = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      name: data.get('name'),
      url: data.get('url'),
      timeoutMs: Number(data.get('timeoutMs')),
      retry: { maxAttempts: Number(data.get('maxAttempts')), baseDelayMs: Number(data.get('baseDelayMs')), maxDelayMs: 3600000 },
      autoPauseAfter: Number(data.get('autoPauseAfter')),
    });
  };
  return <form className="destination-form" onSubmit={submit}><label>Name<input name="name" required minLength="2" /></label><label>HTTP(S) URL<input name="url" type="url" required placeholder="https://your-app.example/webhooks" /></label><div className="form-grid compact"><label>Attempts<input name="maxAttempts" type="number" defaultValue="5" min="1" max="10" /></label><label>Base delay (ms)<input name="baseDelayMs" type="number" defaultValue="3000" min="100" /></label><label>Timeout (ms)<input name="timeoutMs" type="number" defaultValue="10000" min="500" max="30000" /></label><label>Auto-pause after consecutive failures<input name="autoPauseAfter" type="number" defaultValue="10" min="0" max="100" /><small>Set to 0 to disable auto-pause.</small></label></div><div className="action-row"><button className="button button-primary">Add destination</button><button className="button button-quiet" type="button" onClick={onCancel}>Cancel</button></div></form>;
}

function SourceEditForm({ source, onSubmit, onCancel }) {
  const [scheme, setScheme] = useState(source.verification.scheme);
  const submit = (event) => {
    event.preventDefault();
    const data = new FormData(event.currentTarget);
    onSubmit({
      name: data.get('name'),
      dedupeHeader: data.get('dedupeHeader') || undefined,
      verification: {
        scheme,
        ...(data.get('secret') ? { secret: data.get('secret') } : {}),
      },
    });
  };
  return <form className="destination-form inline-edit" onSubmit={submit}>
    <label>Source name<input name="name" defaultValue={source.name} required minLength="2" maxLength="60" /></label>
    <label>Deduplication header<input name="dedupeHeader" defaultValue={source.dedupeHeader ?? ''} /></label>
    <label>Signature scheme<select value={scheme} onChange={(event) => setScheme(event.target.value)}><option value="hmac-sha256-hex">HMAC SHA-256 (hex)</option><option value="standard-webhooks">Standard Webhooks</option><option value="none">No verification</option></select></label>
    {scheme !== 'none' && <label>Signing secret<input name="secret" type="password" minLength="16" required={scheme !== source.verification.scheme} /><small>Leave blank to keep the current secret.</small></label>}
    <div className="action-row"><button className="button button-primary">Save source</button><button className="button button-quiet" type="button" onClick={onCancel}>Cancel</button></div>
  </form>;
}

function DestinationRow({ destination, onEdit, onTest, onDelete }) {
  const [editing, setEditing] = useState(false);
  const enabled = destination.enabled;
  return <div className="destination-row">
    <div className="destination-meta"><span className="destination-icon">↗</span><strong>{destination.name}</strong><code>{destination.url}</code><span className={destination.enabled ? 'enabled-label' : 'muted'}>{destination.enabled ? 'Enabled' : 'Paused'}</span></div>
    <div className="destination-actions"><button className="button button-quiet" onClick={() => onEdit(destination._id, { enabled: !enabled })}>{enabled ? 'Pause' : 'Resume'}</button><button className="button button-quiet" onClick={() => setEditing((value) => !value)}>Edit</button><button className="button button-quiet" onClick={() => onTest(destination._id)}>Send test</button><button className="button button-quiet danger-text" onClick={() => onDelete(destination._id)}>Delete</button></div>
    {editing && <form className="destination-form inline-edit" onSubmit={(event) => { event.preventDefault(); const data = new FormData(event.currentTarget); onEdit(destination._id, { name: data.get('name'), url: data.get('url'), timeoutMs: Number(data.get('timeoutMs')), retry: { maxAttempts: Number(data.get('maxAttempts')), baseDelayMs: Number(data.get('baseDelayMs')), maxDelayMs: destination.retry.maxDelayMs }, autoPauseAfter: Number(data.get('autoPauseAfter')) }); setEditing(false); }}><label>Name<input name="name" defaultValue={destination.name} required /></label><label>URL<input name="url" type="url" defaultValue={destination.url} required /></label><div className="form-grid compact"><label>Attempts<input name="maxAttempts" type="number" defaultValue={destination.retry.maxAttempts} min="1" max="10" /></label><label>Base delay (ms)<input name="baseDelayMs" type="number" defaultValue={destination.retry.baseDelayMs} min="100" /></label><label>Timeout (ms)<input name="timeoutMs" type="number" defaultValue={destination.timeoutMs} min="500" max="30000" /></label><label>Auto-pause failures<input name="autoPauseAfter" type="number" defaultValue={destination.autoPauseAfter ?? 10} min="0" max="100" /></label></div><div className="action-row"><button className="button button-primary">Save</button></div></form>}
  </div>;
}

export default function App() {
  const client = useQueryClient();
  const me = useQuery({ queryKey: queryKeys.me, queryFn: () => api('/api/auth/me'), retry: false });
  const [notice, setNotice] = useNotice();
  const navigate = useNavigate();
  const login = async (body) => {
    await api('/api/auth/login', { method: 'POST', body });
    await client.invalidateQueries({ queryKey: queryKeys.me });
    navigate('/overview', { replace: true });
  };
  const logout = async () => {
    await api('/api/auth/logout', { method: 'POST' });
    await client.setQueryData(queryKeys.me, null);
    navigate('/login', { replace: true });
  };
  if (me.isLoading) return <main className="loading-screen">Loading Redrive…</main>;
  if (!me.data) {
    return <Routes><Route path="/login" element={<LoginPage onLogin={login} />} /><Route path="*" element={<Navigate to="/login" replace />} /></Routes>;
  }
  return <AppShell email={me.data.email} onLogout={logout}>
    {notice && <div className="toast" role="status">{notice}<button onClick={() => setNotice('')} aria-label="Dismiss notification">×</button></div>}
    <Routes>
      <Route path="/" element={<Navigate to="/overview" replace />} />
      <Route path="/overview" element={<OverviewPage />} />
      <Route path="/inbox" element={<InboxPage setNotice={setNotice} />} />
      <Route path="/events/:id" element={<EventPage setNotice={setNotice} />} />
      <Route path="/attention" element={<AttentionPage setNotice={setNotice} />} />
      <Route path="/sources" element={<SourcesPage setNotice={setNotice} />} />
      <Route path="*" element={<Navigate to="/overview" replace />} />
    </Routes>
  </AppShell>;
}
