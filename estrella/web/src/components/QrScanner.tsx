import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import jsQR from 'jsqr';
import { Modal, Notice } from './ui';

/** Escáner de QR dentro de la app: lee el QR de asistencia que enseña la dirección y ficha al momento. */
export function QrScanner({ onClose }: { onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null);
  const nav = useNavigate();
  const [err, setErr] = useState('');
  useEffect(() => {
    let stream: MediaStream | undefined;
    let raf = 0;
    let stop = false;
    const canvas = document.createElement('canvas');
    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    const scan = () => {
      if (stop) return;
      const v = video.current;
      if (v && v.readyState >= 2 && ctx) {
        const w = 480, h = Math.round((v.videoHeight / v.videoWidth) * w) || 480;
        canvas.width = w; canvas.height = h;
        ctx.drawImage(v, 0, 0, w, h);
        const r = jsQR(ctx.getImageData(0, 0, w, h).data, w, h, { inversionAttempts: 'dontInvert' });
        if (r?.data) {
          try {
            const u = new URL(r.data, location.origin);
            const m = u.pathname.match(/^\/checkin\/([0-9a-f-]{36})$/i);
            if (m) { stop = true; onClose(); nav(`/checkin/${m[1]}${u.search}`); return; }
            if (u.pathname === '/fichar') { stop = true; onClose(); nav(`/fichar${u.search}`); return; }
            setErr('Ese QR no es el de asistencia de la banda.');
          } catch { setErr('Ese QR no es el de asistencia de la banda.'); }
        }
      }
      raf = requestAnimationFrame(scan);
    };
    navigator.mediaDevices?.getUserMedia({ video: { facingMode: 'environment' }, audio: false })
      .then((s) => {
        stream = s;
        if (stop) { s.getTracks().forEach((t) => t.stop()); return; }
        const v = video.current!;
        v.srcObject = s;
        v.setAttribute('playsinline', 'true');
        void v.play();
        scan();
      })
      .catch(() => setErr('No se puede abrir la cámara. Dale permiso a la cámara o escanea el QR con la cámara del móvil.'));
    return () => { stop = true; cancelAnimationFrame(raf); stream?.getTracks().forEach((t) => t.stop()); };
  }, []); // eslint-disable-line
  return (
    <Modal title="Escanea el QR de asistencia" onClose={onClose}>
      <div className="stack" style={{ alignItems: 'center' }}>
        <div className="qr-cam"><video ref={video} muted playsInline /><i /></div>
        {err ? <Notice kind="warn">{err}</Notice> : <p className="small muted" style={{ textAlign: 'center' }}>Apunta al QR que enseña la dirección. Se ficha solo.</p>}
      </div>
    </Modal>
  );
}
