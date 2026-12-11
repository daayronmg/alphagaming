import { useEffect, useRef, useState, type ReactNode } from 'react';
import { NavLink, Outlet, useLocation, useNavigate, Link } from 'react-router-dom';
import {
  Home, CalendarDays, Library, Radio, Megaphone, MessageCircleQuestion, GraduationCap, Bot, Users, BarChart3,
  Settings, Shield, Package, LogOut, Moon, Sun, Wifi, WifiOff, RefreshCw, Siren, CloudUpload, Baton, Music, Bell, UserRound, Trophy, Inbox, QrCode, UserPlus,
} from './icons';
import { useAuth } from '../lib/auth';
import { rt, useConn, useRealtime } from '../lib/realtime';
import { get, post, fileUrl } from '../lib/api';
import { useToast, Modal } from './ui';
import { onOutbox, pending } from '../lib/offline';
import { initials } from '../lib/format';
import { PasskeyOffer } from './PasskeyOffer';
import { PushOffer } from './PushOffer';

export function useTheme(): ['dark' | 'light', () => void] {
  const [t, setT] = useState<'dark' | 'light'>(() => (localStorage.getItem('estrella.theme') as any) || (matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark'));
  useEffect(() => { document.documentElement.dataset.theme = t; localStorage.setItem('estrella.theme', t); }, [t]);
  return [t, () => setT((x) => (x === 'dark' ? 'light' : 'dark'))];
}

/** Logotipo de la banda: el que suba la dirección o, si no, el escudo incluido con la aplicación. */
export const logoUrl = (b: { logoFileId?: string }) => (b.logoFileId ? '/api/files/logo' : '/logo-256.webp');

export function autoFollowEnabled() { return localStorage.getItem('estrella.autofollow') !== '0'; }

function ConnBadge() {
  const s = useConn();
  const [queued, setQueued] = useState(0);
  // solo avisa si lleva un rato sin conexión (al abrir la app o cambiar de red se reconecta sola en unos segundos)
  const [lost, setLost] = useState(false);
  useEffect(() => {
    if (s === 'conectado') { setLost(false); return; }
    const t = setTimeout(() => setLost(true), 15000);
    return () => clearTimeout(t);
  }, [s]);
  useEffect(() => { pending().then((p) => setQueued(p.length)); return onOutbox(setQueued); }, []);
  if (!queued && !lost) return null;
  return (
    <div className="row" style={{ gap: 6 }}>
      {queued > 0 && <span className="badge warn"><CloudUpload size={13} /> {queued} pendiente{queued > 1 ? 's' : ''}</span>}
      {lost && <span className="badge danger" data-testid="conn-status"><WifiOff size={13} /> <span className="hide-sm">Sin conexión</span></span>}
    </div>
  );
}

export default function Layout() {
  const { me, logout, can, canSection, isStaff, branding, prefs } = useAuth();
  const [theme, toggleTheme] = useTheme();
  const toast = useToast();
  const nav = useNavigate();
  const loc = useLocation();
  const [urgent, setUrgent] = useState<any[]>([]);
  const [live, setLive] = useState<any | null>(null);
  const [doubtCount, setDoubtCount] = useState(0);
  const [unread, setUnread] = useState(0);
  useEffect(() => { const f = () => { setUnread(0); setUrgent([]); }; window.addEventListener('estrella:avisos-leidos', f); return () => window.removeEventListener('estrella:avisos-leidos', f); }, []);
  const [solCount, setSolCount] = useState(0);
  const [more, setMore] = useState(false);
  const followed = useRef<string | null>(null);
  const director = can('live.direct');
  const manageDoubts = can('scores.publish') || canSection('doubts');
  const seeRequests = me?.role === 'director' || can('members.manage');
  // equipo de redes: solo las inscripciones, en su propia sección arriba del menú
  const seeInscripciones = !seeRequests && !!me?.permissions?.includes('redes.inscripciones');

  const loadSide = async () => {
    try {
      const anns = await get<any[]>('/comms/announcements');
      setUrgent(anns.filter((a) => a.urgent && !a.read));
      setUnread(anns.filter((a) => !a.read).length);
    } catch { /* sin conexión */ }
    try {
      const l = await get<any[]>('/live/active');
      setLive(l[0] ?? null);
      if (l[0] && !director && autoFollowEnabled() && followed.current !== l[0].id && sessionStorage.getItem('estrella.followed') !== l[0].id && (loc.pathname === '/' || loc.pathname === '/directo')) {
        sessionStorage.setItem('estrella.followed', l[0].id);
        followed.current = l[0].id;
        nav(loc.pathname === '/directo' ? `/directo/${l[0].id}` : '/en-directo');
      }
    } catch { /* */ }
    if (seeRequests || seeInscripciones) get('/solicitudes/pendientes').then((c) => setSolCount(c.count)).catch(() => {});
    if (manageDoubts) get('/doubts/counts').then((c) => setDoubtCount(c.nueva + c.pendiente)).catch(() => {});
  };
  useEffect(() => {
    const f = (e: Event) => setSolCount((e as CustomEvent<number>).detail);
    window.addEventListener('estrella:solicitudes', f); return () => window.removeEventListener('estrella:solicitudes', f);
  }, []);
  useEffect(() => { loadSide(); }, [me?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  useRealtime((m) => {
    switch (m.t) {
      case 'announcement': {
        const a = m.announcement;
        if (a.urgent) { setUrgent((u) => [a, ...u.filter((x) => x.id !== a.id)]); toast({ kind: 'urgent', title: a.title, text: a.body }); navigator.vibrate?.([200, 100, 200]); }
        else if (!prefs.mute_non_urgent && localStorage.getItem('estrella.liveSilent') !== '1' && prefs.categories?.avisos !== false) toast({ kind: 'info', title: 'Nuevo aviso', text: a.title });
        setUnread((n) => n + 1);
        break;
      }
      case 'live:started':
        loadSide();
        if (!director && autoFollowEnabled() && followed.current !== m.sessionId) {
          followed.current = m.sessionId; sessionStorage.setItem('estrella.followed', m.sessionId);
          // pantalla completa sencilla; quien ya estaba en la vista avanzada sigue en ella
          nav(location.pathname.startsWith('/directo') ? `/directo/${m.sessionId}` : '/en-directo');
          toast({ kind: 'info', title: 'Ensayo en directo', text: `${m.by} ha empezado el ensayo.` });
        }
        break;
      case 'live:ended': setLive(null); break;
      case 'doubt:new': if (manageDoubts) { setDoubtCount((n) => n + 1); if (!prefs.mute_non_urgent) toast({ kind: 'info', title: `Duda de ${m.doubt.author_name}`, text: `${m.doubt.marcha_title}: ${m.doubt.text}` }); } break;
      case 'doubt:reply': if (m.reply.author_id !== me?.id) toast({ kind: 'ok', title: 'Respuesta a tu duda', text: m.reply.text || 'Nueva respuesta (audio o dibujo)' }); break;
      case 'solicitud': if (seeRequests || (seeInscripciones && m.solicitud.kind === 'ingreso')) { setSolCount((n) => n + 1); toast({ kind: 'info', title: m.solicitud.kind === 'actuacion' ? 'Nueva petición de actuación' : 'Alguien quiere entrar en la banda', text: m.solicitud.name }); } break;
      case 'reconnected': loadSide(); break;
    }
  }, [prefs, director, manageDoubts, seeRequests, seeInscripciones, me?.id]);

  if (!me) return null;
  const appName = branding.appName ?? 'ESTRELLA';

  const links: { to: string; label: string; icon: ReactNode; show?: boolean; count?: number; group?: string }[] = [
    { to: '/', label: 'Inicio', icon: <Home size={19} /> },
    { to: '/inscripciones', label: 'Inscripciones', icon: <UserPlus size={19} />, show: seeInscripciones, count: solCount },
    { to: '/calendario', label: 'Agenda', icon: <CalendarDays size={19} /> },
    { to: '/biblioteca', label: 'Marchas', icon: <Library size={19} /> },
    { to: director ? '/dirigir' : '/en-directo', label: director ? 'Dirigir ensayo' : 'Ensayo en directo', icon: <Radio size={19} />, count: live ? 1 : 0 },
    { to: '/avisos', label: 'Avisos', icon: <Megaphone size={19} />, count: unread },
    { to: '/dudas', label: manageDoubts ? 'Bandeja de dudas' : 'Mis dudas', icon: <MessageCircleQuestion size={19} />, count: manageDoubts ? doubtCount : 0, group: 'Más' },
    { to: '/academia', label: 'Academia', icon: <GraduationCap size={19} />, group: 'Más' },
    { to: '/asistente', label: 'Asistente', icon: <Bot size={19} />, group: 'Más' },
    { to: '/direccion', label: 'Panel de dirección', icon: <Baton size={19} />, show: director, group: 'Dirección' },
    { to: '/solicitudes', label: 'Solicitudes', icon: <Inbox size={19} />, show: seeRequests, count: solCount, group: 'Dirección' },
    { to: '/qr-entrada', label: 'QR de la entrada', icon: <QrCode size={19} />, show: can('events.manage'), group: 'Dirección' },
    { to: '/componentes', label: 'Componentes', icon: <Users size={19} />, show: isStaff || can('members.manage'), group: 'Dirección' },
    { to: '/estadisticas', label: 'Estadísticas', icon: <BarChart3 size={19} />, show: can('stats.view') || canSection('attendance'), group: 'Dirección' },
    { to: '/inventario', label: 'Material y uniformidad', icon: <Package size={19} />, group: 'Dirección', show: isStaff },
    { to: '/admin', label: 'Administración', icon: <Shield size={19} />, show: me.role === 'director' || can('assignments.manage'), group: 'Dirección' },
    { to: '/logros', label: 'Mis logros', icon: <Trophy size={19} />, group: 'Personal' },
    { to: '/ajustes', label: 'Mi cuenta', icon: <Settings size={19} />, group: 'Personal' },
  ];
  const visible = links.filter((l) => l.show !== false);
  let lastGroup: string | undefined;

  const ackUrgent = async (id: string) => {
    await post(`/comms/announcements/${id}/read`).catch(() => {});
    setUrgent((u) => u.filter((x) => x.id !== id));
  };

  return (
    <div className={`app ${loc.pathname === '/en-directo' ? 'is-immersive' : ''}`}>
      <aside className="sidebar">
        <Link to="/" className="brand">
          <div className="brand-mark"><img src={logoUrl(branding)} alt="" /></div>
          <div><div className="brand-name">{appName}</div><div className="brand-sub">{branding.bandName}</div></div>
        </Link>
        {me.canSwitchMode && <div className="side-mode"><ModeSwitch member={!!me.actingMember} onDone={() => {}} /></div>}
        {visible.map((l) => {
          const header = l.group && l.group !== lastGroup ? <div className="nav-group" key={`g-${l.group}`}>{l.group}</div> : null;
          lastGroup = l.group ?? lastGroup;
          return [header, (
            <NavLink key={l.to} to={l.to} end={l.to === '/'} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>
              {l.icon}<span>{l.label}</span>{!!l.count && <span className="count">{l.count}</span>}
            </NavLink>
          )];
        })}
        <div style={{ flex: 1 }} />
        <div className="list-item" style={{ padding: 8 }}>
          <div className="avatar">{me.photo_file_id ? <img src={fileUrl(me.photo_file_id)} alt="" /> : initials(me.name)}</div>
          <div className="grow"><div className="small ellipsis" style={{ fontWeight: 650 }}>{me.name}</div><div className="xs faint">{me.role === 'director' ? 'Dirección musical' : me.role === 'leader' ? 'Responsable' : 'Componente'}</div></div>
          <button className="btn icon ghost sm" onClick={async () => { await logout(); nav('/login'); }} title="Cerrar sesión" aria-label="Cerrar sesión"><LogOut size={16} /></button>
        </div>
      </aside>
      <div className="main">
        {urgent[0] && (
          <div className="urgent-banner" role="alert" data-testid="urgent-banner">
            <Siren size={20} />
            <div className="grow"><div>{urgent[0].title}</div><div className="small" style={{ fontWeight: 450, opacity: .9 }}>{urgent[0].body}</div></div>
            <button className="btn sm" onClick={() => ackUrgent(urgent[0].id)}>Leído</button>
          </div>
        )}
        {live && !['/directo', '/direccion', '/dirigir', '/en-directo'].some((p) => loc.pathname.startsWith(p)) && (
          <div className="live-banner">
            <span className="dot-status on" /> <span className="grow">Ensayo en directo{live.event_title ? ` · ${live.event_title}` : ''}{live.state?.marchaTitle ? ` · ${live.state.marchaTitle}` : ''}</span>
            <Link className="btn sm primary" to={director ? '/dirigir' : '/en-directo'}>{director ? 'Dirigir' : 'Entrar'}</Link>
          </div>
        )}
        <header className="topbar">
          <Link to="/" className="topbar-brand grow">
            <img src={logoUrl(branding)} alt="" />
            <span className="ellipsis"><b>{appName}</b><small>{branding.bandName}</small></span>
          </Link>
          <div className="grow hide-mobile" />
          {me.actingMember && <button className="mode-pill" onClick={() => setMore(true)} title="Estás en modo músico">Modo músico</button>}
          <ConnBadge />
          <button className="btn icon ghost" onClick={toggleTheme} aria-label="Cambiar tema" title="Modo claro/oscuro">{theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}</button>
        </header>
        <Outlet />
      </div>
      <nav className="bottom-nav">
        <NavLink to="/calendario" className={({ isActive }) => (isActive ? 'active' : '')} aria-label="Agenda"><CalendarDays size={24} /><span>Agenda</span></NavLink>
        <NavLink to="/biblioteca" className={({ isActive }) => (isActive ? 'active' : '')} aria-label="Marchas"><Music size={24} /><span>Marchas</span></NavLink>
        <NavLink to="/" end className={({ isActive }) => `nav-home ${isActive ? 'active' : ''}`} aria-label="Inicio"><img src={logoUrl(branding)} alt="" /><span>Inicio</span></NavLink>
        <NavLink to="/avisos" className={({ isActive }) => (isActive ? 'active' : '')} aria-label="Avisos"><Bell size={24} />{unread > 0 && <span className="dot" />}<span>Avisos</span></NavLink>
        <button onClick={() => setMore(true)} aria-label="Perfil y más opciones" className={more ? 'active' : ''}>{me.photo_file_id ? <span className="nav-avatar"><img src={fileUrl(me.photo_file_id)} alt="" /></span> : <UserRound size={24} />}{doubtCount > 0 && <span className="dot" />}<span>Más</span></button>
      </nav>
      {loc.pathname === '/' && !live && <PasskeyOffer />}
      {(loc.pathname === '/' || loc.pathname === '/calendario') && !live && <PushOffer />}
      {more && (
        <Modal title={appName} onClose={() => setMore(false)}>
          <div className="stack sm">
            {me.canSwitchMode && <ModeSwitch member={!!me.actingMember} onDone={() => setMore(false)} />}
            {visible.map((l) => (
              <NavLink key={l.to} to={l.to} end={l.to === '/'} onClick={() => setMore(false)} className={({ isActive }) => `nav-link ${isActive ? 'active' : ''}`}>{l.icon}<span>{l.label}</span>{!!l.count && <span className="count">{l.count}</span>}</NavLink>
            ))}
            <div className="sep" />
            <button className="nav-link btn ghost" style={{ justifyContent: 'flex-start' }} onClick={async () => { await logout(); nav('/login'); }}><LogOut size={19} /> Cerrar sesión</button>
          </div>
        </Modal>
      )}
    </div>
  );
}

/** Solo para quien tiene el permiso: pasar de dirección a músico (y volver) en este dispositivo. */
function ModeSwitch({ member, onDone }: { member: boolean; onDone: () => void }) {
  const { refresh } = useAuth();
  const nav = useNavigate();
  const [busy, setBusy] = useState(false);
  const set = async (m: boolean) => {
    if (m === member || busy) return;
    setBusy(true);
    try { await post('/auth/mode', { member: m }); await refresh(); onDone(); nav('/'); } finally { setBusy(false); }
  };
  return (
    <div className="mode-switch" role="group" aria-label="Modo">
      <button className={!member ? 'on' : ''} onClick={() => set(false)} disabled={busy}>Dirección</button>
      <button className={member ? 'on' : ''} onClick={() => set(true)} disabled={busy}>Músico</button>
    </div>
  );
}
