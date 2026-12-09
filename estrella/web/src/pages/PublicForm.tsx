/**
 * Páginas públicas (sin cuenta) para enlazar desde las historias de Instagram:
 * /unete → quiero entrar en la banda · /contratar → contratar una actuación.
 */
import { useEffect, useState, type FormEvent } from 'react';
import { post } from '../lib/api';
import { CheckCircle2 } from '../components/icons';

type Kind = 'ingreso' | 'actuacion';
const INSTRUMENTOS = ['Corneta', 'Trompeta', 'Trombón', 'Bombardino', 'Tuba', 'Caja', 'Bombo', 'Platos', 'Otro', 'Aún no lo sé'];
const EXPERIENCIA = ['No he tocado nunca', 'Sé algo de música', 'He tocado en otra banda', 'Toco en otra banda ahora'];
const ACTOS = ['Procesión / salida procesional', 'Traslado', 'Concierto', 'Certamen', 'Pregón o acto de hermandad', 'Boda u otro acto', 'Otro'];
const TXT: Record<Kind, { eyebrow: string; title: string; tag: string; sub: string; ok: string; btn: string }> = {
  ingreso: {
    eyebrow: 'Quiero entrar en la banda', title: 'Únete', tag: '#desdeDENTRO',
    sub: 'No hace falta experiencia: te enseñamos desde cero. Déjanos tus datos y te escribimos para que vengas a conocernos a un ensayo.',
    ok: 'Te escribiremos muy pronto para que vengas a un ensayo. ¡Bienvenido a bordo!', btn: 'Quiero entrar',
  },
  actuacion: {
    eyebrow: 'Contrata a la banda', title: 'Actuaciones', tag: '#bandaESTRELLA',
    sub: 'Procesiones, traslados, conciertos, certámenes y actos. Cuéntanos qué necesitas y te enviamos disponibilidad y condiciones.',
    ok: 'Hemos recibido tu petición. La dirección de la banda se pondrá en contacto contigo lo antes posible.', btn: 'Enviar petición',
  },
};
const fmtDate = (iso: string) => (iso ? iso.split('-').reverse().join('/') : '');

export default function PublicForm({ kind }: { kind: Kind }) {
  const t = TXT[kind];
  const [f, setF] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [done, setDone] = useState(false);
  const set = (k: string) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  useEffect(() => { document.title = `${t.eyebrow} · Banda Estrella`; return () => { document.title = 'ESTRELLA'; }; }, [t.title]);

  const submit = async (e: FormEvent) => {
    e.preventDefault(); setErr('');
    if (!f.phone?.trim() && !f.email?.trim()) return setErr('Déjanos un teléfono o un correo para poder contestarte.');
    setBusy(true);
    const data = kind === 'actuacion'
      ? { evento: f.evento ?? '', fecha: fmtDate(f.fecha ?? ''), hora: f.hora ?? '', lugar: f.lugar ?? '' }
      : { instrumento: f.instrumento ?? '', edad: f.edad ?? '', experiencia: f.experiencia ?? '' };
    try {
      await post('/publico/solicitudes', { kind, name: f.name ?? '', phone: f.phone ?? '', email: f.email ?? '', message: f.message ?? '', data, web: f.web ?? '' });
      setDone(true); window.scrollTo(0, 0);
    } catch (e) { setErr((e as Error).message); } finally { setBusy(false); }
  };

  return (
    <div className="pub">
      <header className="pub-hero">
        <img src="/escudo-oro.png" alt="Escudo de la Banda Estrella" className="pub-logo" />
        <div className="pub-kicker">Banda de Cornetas y Tambores<br />Estrella / Málaga /</div>
        <div className="pub-eyebrow">{t.eyebrow}</div>
        <h1 className="pub-title" style={{ fontSize: `min(9rem, calc((100vw - 64px) / ${(t.title.length * 0.5).toFixed(2)}))` }}>{t.title}</h1>
        <div className="pub-tag"><span />{t.tag}</div>
        <p>{t.sub}</p>
      </header>
      <main className="pub-body">
        {done ? (
          <div className="pub-card pub-done">
            <CheckCircle2 size={44} />
            <h2 className="pub-title">Recibido</h2>
            <p>{t.ok}</p>
            <div className="pub-motto">El galeón sigue navegando</div>
          </div>
        ) : (
          <form className="pub-card" onSubmit={submit}>
            <label>{kind === 'actuacion' ? 'Nombre o entidad (hermandad, ayuntamiento…)' : 'Nombre y apellidos'}
              <input required minLength={2} maxLength={120} autoComplete="name" value={f.name ?? ''} onChange={set('name')} /></label>
            {kind === 'ingreso' ? <>
              <div className="pub-2">
                <label>Edad<input inputMode="numeric" maxLength={3} value={f.edad ?? ''} onChange={set('edad')} /></label>
                <label>¿Qué te gustaría tocar?
                  <select value={f.instrumento ?? ''} onChange={set('instrumento')}><option value="">Elige…</option>{INSTRUMENTOS.map((x) => <option key={x}>{x}</option>)}</select></label>
              </div>
              <label>¿Has tocado antes?
                <select value={f.experiencia ?? ''} onChange={set('experiencia')}><option value="">Elige…</option>{EXPERIENCIA.map((x) => <option key={x}>{x}</option>)}</select></label>
            </> : <>
              <label>Tipo de acto
                <select value={f.evento ?? ''} onChange={set('evento')}><option value="">Elige…</option>{ACTOS.map((x) => <option key={x}>{x}</option>)}</select></label>
              <div className="pub-2">
                <label>Fecha<input type="date" value={f.fecha ?? ''} onChange={set('fecha')} /></label>
                <label>Hora<input type="time" value={f.hora ?? ''} onChange={set('hora')} /></label>
              </div>
              <label>Lugar (localidad, iglesia, recorrido…)<input maxLength={200} value={f.lugar ?? ''} onChange={set('lugar')} /></label>
            </>}
            <div className="pub-2">
              <label>Teléfono<input type="tel" autoComplete="tel" maxLength={40} value={f.phone ?? ''} onChange={set('phone')} /></label>
              <label>Correo<input type="email" autoComplete="email" maxLength={160} value={f.email ?? ''} onChange={set('email')} /></label>
            </div>
            <label>{kind === 'actuacion' ? 'Cuéntanos más (duración, repertorio, presupuesto…)' : '¿Algo que quieras contarnos? (opcional)'}
              <textarea rows={4} maxLength={3000} value={f.message ?? ''} onChange={set('message')} /></label>
            {/* campo trampa para robots: oculto a las personas */}
            <input className="pub-hp" tabIndex={-1} autoComplete="off" aria-hidden="true" value={f.web ?? ''} onChange={set('web')} />
            {err && <div className="pub-err">{err}</div>}
            <button className="pub-btn" disabled={busy}>{busy ? 'Enviando…' : t.btn}</button>
            <p className="pub-legal">Solo usaremos tus datos para contestarte sobre esta solicitud.</p>
          </form>
        )}
      </main>
      <i className="pub-corner tl" /><i className="pub-corner tr" /><i className="pub-corner bl" /><i className="pub-corner br" />
      <footer className="pub-foot">
        <span>El galeón sigue navegando</span>
        <a href="https://instagram.com/bctestrellamlg" target="_blank" rel="noreferrer">@bctestrellamlg</a>
      </footer>
    </div>
  );
}
