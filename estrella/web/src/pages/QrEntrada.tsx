import { useEffect, useState } from 'react';
import QRCode from 'qrcode';
import { Printer, RefreshCw } from '../components/icons';
import { get, post } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Confirm, ErrorBox, Spinner, useToast } from '../components/ui';
import { logoUrl } from '../components/Layout';

/** Dirección: el QR fijo para imprimir y pegar en la entrada del local. */
export default function QrEntrada() {
  const { branding } = useAuth();
  const toast = useToast();
  const [img, setImg] = useState('');
  const [err, setErr] = useState('');
  const [renew, setRenew] = useState(false);
  const draw = async (code: string) => setImg(await QRCode.toDataURL(`${location.origin}/fichar?c=${code}`, { width: 900, margin: 1, errorCorrectionLevel: 'M' }));
  useEffect(() => { get<{ code: string }>('/events/qr-entrada').then((r) => draw(r.code)).catch((e) => setErr(e.message)); }, []);
  if (err) return <div className="page"><ErrorBox error={err} /></div>;
  if (!img) return <Spinner />;
  return (
    <div className="page stack lg">
      <div className="page-head no-print"><div><div className="eyebrow">Asistencia</div><h1>QR de la entrada</h1></div></div>
      <p className="muted no-print" style={{ margin: 0 }}>Imprímelo y pégalo en la entrada del local. Al llegar, cada uno abre la app, pulsa «Fichar: escanear el QR» en Inicio y queda fichado en el ensayo de ese día (desde 1 hora antes de la citación hasta que acaba; si llega más de 15 min tarde, con retraso).</p>
      <div className="row no-print" style={{ gap: 10, flexWrap: 'wrap' }}>
        <button className="btn primary lg" onClick={() => window.print()}><Printer size={20} /> Imprimir</button>
        <a className="btn lg" href={img} download="qr-entrada-banda.png">Descargar imagen</a>
      </div>
      <div className="qr-poster">
        <img className="qr-poster-logo" src={logoUrl(branding)} alt="" />
        <h2>{branding.bandName}</h2>
        <div className="qr-poster-big">📲 ESCANEA AL LLEGAR</div>
        <img className="qr-poster-code" src={img} alt="QR para fichar" />
        <p>Abre la <b>app de la banda</b> → <b>«Fichar: escanear el QR»</b> y apunta aquí.<br />Así quedas apuntado en el ensayo.</p>
      </div>
      <button className="btn ghost no-print" style={{ alignSelf: 'flex-start' }} onClick={() => setRenew(true)}><RefreshCw size={16} /> Cambiar el código</button>
      {renew && <Confirm danger yes="Cambiar código" text="El QR que tengáis impreso dejará de valer y habrá que imprimir el nuevo. ¿Seguro?" onClose={() => setRenew(false)}
        onYes={async () => { const r = await post<{ code: string }>('/events/qr-entrada/nuevo', {}); await draw(r.code); setRenew(false); toast({ kind: 'ok', text: 'Código cambiado. Imprime el nuevo.' }); }} />}
    </div>
  );
}
