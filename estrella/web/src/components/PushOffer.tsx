import { useEffect, useState } from 'react';
import { Bell } from './icons';
import { Modal, useToast } from './ui';
import { pushSupported, pushActive, enablePush, declinePush, pushDeclined, isIos, isStandalone } from '../lib/push';

/** Al entrar en la web, si este móvil u ordenador no tiene los avisos activados, propone activarlos («Ahora no» lo deja hasta la próxima vez que entre). */
export function PushOffer() {
  const toast = useToast();
  const [show, setShow] = useState(false);
  const [ios, setIos] = useState(false); // iPhone en Safari: primero hay que añadir la app a la pantalla de inicio
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    if (pushDeclined()) return;
    if (isIos() && !isStandalone()) { const t = setTimeout(() => { setIos(true); setShow(true); }, 2500); return () => clearTimeout(t); }
    if (!pushSupported() || Notification.permission === 'denied') return;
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
  if (ios) return (
    <Modal title="Activa los avisos de la banda" onClose={no} footer={<button className="btn primary" onClick={no}>Entendido</button>}>
      <div className="stack" style={{ alignItems: 'center', textAlign: 'center' }}>
        <Bell size={56} />
        <p style={{ margin: 0 }}>En iPhone, para que te lleguen los avisos de ensayos, añade la app a la pantalla de inicio:</p>
        <ol style={{ margin: 0, textAlign: 'left', paddingLeft: 20 }}>
          <li>Toca el botón <b>Compartir</b> de Safari (el cuadrado con la flecha).</li>
          <li>Elige <b>Añadir a pantalla de inicio</b>.</li>
          <li>Abre la app desde el icono nuevo y dale a <b>Activar avisos</b>.</li>
        </ol>
      </div>
    </Modal>
  );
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
