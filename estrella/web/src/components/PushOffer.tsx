import { useEffect, useState } from 'react';
import { Bell } from './icons';
import { Modal, useToast } from './ui';
import { pushSupported, pushActive, enablePush, declinePush, pushDeclined, isStandalone } from '../lib/push';

/** Una vez por móvil (con la app instalada): propone activar los avisos de ensayos y actuaciones. */
export function PushOffer() {
  const toast = useToast();
  const [show, setShow] = useState(false);
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (!pushSupported() || pushDeclined() || Notification.permission === 'denied') return;
    if (!isStandalone() && !/android/i.test(navigator.userAgent)) return; // en ordenador o Safari sin instalar, no molestar
    let t: ReturnType<typeof setTimeout>;
    const check = async () => {
      // si hay otra ventana abierta (p. ej. la de Face ID), esperar a que se cierre
      if (document.querySelector('.modal-back')) { t = setTimeout(check, 3000); return; }
      if (!(await pushActive().catch(() => true))) setShow(true);
    };
    t = setTimeout(check, 2500);
    return () => clearTimeout(t);
  }, []);
  if (!show) return null;
  const no = () => { declinePush(); setShow(false); };
  const yes = async () => {
    setBusy(true);
    try { await enablePush(); toast({ kind: 'ok', text: 'Avisos activados: te llegarán los ensayos al móvil.' }); setShow(false); }
    catch (e) { toast({ kind: 'error', text: (e as Error).message }); } finally { setBusy(false); }
  };
  return (
    <Modal title="¿Te avisamos de los ensayos?" onClose={no}
      footer={<><button className="btn" onClick={no}>Ahora no</button><button className="btn primary" disabled={busy} onClick={yes}><Bell size={18} /> Activar avisos</button></>}>
      <div className="stack" style={{ alignItems: 'center', textAlign: 'center' }}>
        <Bell size={56} />
        <p style={{ margin: 0 }}>Cuando se ponga un ensayo o una actuación, o haya un cambio, te llegará un aviso al móvil como un mensaje.</p>
        <p className="small muted" style={{ margin: 0 }}>Lo puedes quitar cuando quieras en Mi cuenta.</p>
      </div>
    </Modal>
  );
}
