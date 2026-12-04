'use client';

import { useRouter } from 'next/navigation';
import { useCallback, useEffect, useState, useTransition } from 'react';
import { conectarWhatsapp, desconectarWhatsapp, enviarWhatsapp, estadoWhatsapp, type EstadoWhatsappUI } from '@/server/actions/whatsapp';
import { useTienePermiso } from '@/components/layout/SesionContexto';
import { Badge } from '@/components/ui/Badge';
import { Aviso, Boton, Field, Input } from '@/components/ui/Campos';
import { Seccion } from '@/components/ui/Pagina';

const ETIQUETA = {
  desconectado: { texto: 'Desconectado', tono: 'gris' },
  iniciando: { texto: 'Conectando…', tono: 'ambar' },
  esperando_qr: { texto: 'Esperando escaneo', tono: 'ambar' },
  conectado: { texto: 'Conectado', tono: 'verde' },
} as const;

export function PanelWhatsapp() {
  const router = useRouter();
  const puedeConfigurar = useTienePermiso('whatsapp.configurar');
  const [estado, setEstado] = useState<EstadoWhatsappUI | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [exito, setExito] = useState<string | null>(null);
  const [numeroPrueba, setNumeroPrueba] = useState('');
  const [ocupado, start] = useTransition();

  const refrescar = useCallback(async () => {
    const r = await estadoWhatsapp();
    if (r.ok) setEstado(r.data);
    else setError(r.error);
  }, []);

  // Mientras conecta o espera el QR se consulta seguido (el QR cambia cada ~20 s).
  useEffect(() => {
    void refrescar();
  }, [refrescar]);
  const pendiente = estado?.estado === 'iniciando' || estado?.estado === 'esperando_qr';
  useEffect(() => {
    if (!pendiente) return;
    const t = setInterval(() => void refrescar(), 2500);
    return () => clearInterval(t);
  }, [pendiente, refrescar]);

  const ejecutar = (fn: () => Promise<{ ok: true; data: EstadoWhatsappUI } | { ok: false; error: string }>) =>
    start(async () => {
      setError(null);
      setExito(null);
      const r = await fn();
      if (r.ok) setEstado(r.data);
      else setError(r.error);
    });

  const probar = () =>
    start(async () => {
      setError(null);
      setExito(null);
      const r = await enviarWhatsapp({ tipo: 'prueba', numero: numeroPrueba });
      if (r.ok) setExito(`Mensaje de prueba enviado a ${r.data.numero}.`);
      else setError([r.error, ...Object.values(r.fieldErrors ?? {}).flat()].join(' · '));
      router.refresh();
    });

  const e = estado?.estado ?? 'iniciando';
  const et = ETIQUETA[e];

  return (
    <Seccion
      titulo={
        <span className="flex items-center gap-2">
          Conexión <Badge tono={et.tono}>{estado ? et.texto : 'Consultando…'}</Badge>
        </span>
      }
    >
      <div className="grid gap-3">
        {error ? <Aviso>{error}</Aviso> : null}
        {estado?.error ? <Aviso>{estado.error}</Aviso> : null}
        {exito ? <Aviso tipo="exito">{exito}</Aviso> : null}

        {e === 'conectado' ? (
          <p className="text-[13px]">
            Vinculado al número <b className="font-mono">{estado?.numero}</b>
            {estado?.nombre ? <> ({estado.nombre})</> : null}.
          </p>
        ) : null}

        {e === 'esperando_qr' && estado?.qrImagen ? (
          <div className="flex flex-wrap items-start gap-4">
            {/* eslint-disable-next-line @next/next/no-img-element -- data URL generada en el servidor */}
            <img src={estado.qrImagen} alt="Código QR para vincular WhatsApp" className="size-[240px] rounded border border-borde bg-white p-2" />
            <ol className="list-decimal space-y-1 pl-5 text-[13px]">
              <li>Abra WhatsApp en el celular de la empresa.</li>
              <li>
                Toque <b>Menú (⋮)</b> o <b>Configuración</b> → <b>Dispositivos vinculados</b>.
              </li>
              <li>
                Toque <b>Vincular un dispositivo</b> y escanee este código.
              </li>
              <li className="text-tenue">El código se renueva solo; esta pantalla se actualiza cada pocos segundos.</li>
            </ol>
          </div>
        ) : null}

        {e === 'desconectado' ? (
          <p className="text-[13px] text-tenue">
            Toque <b>Conectar</b> y escanee el código QR con el WhatsApp del celular de la empresa. Use un número dedicado al
            negocio: esta conexión no es la API oficial de WhatsApp y un uso masivo puede hacer que bloqueen el número.
          </p>
        ) : null}

        {puedeConfigurar ? (
          <div className="flex flex-wrap gap-2">
            {e === 'desconectado' ? (
              <Boton variante="primario" onClick={() => ejecutar(conectarWhatsapp)} disabled={ocupado}>
                Conectar
              </Boton>
            ) : null}
            {e !== 'desconectado' ? (
              <Boton
                variante="peligro"
                onClick={() => {
                  if (confirm('¿Desvincular WhatsApp? Para volver a enviar habrá que escanear el QR de nuevo.')) ejecutar(desconectarWhatsapp);
                }}
                disabled={ocupado}
              >
                {e === 'conectado' ? 'Desvincular' : 'Cancelar'}
              </Boton>
            ) : null}
          </div>
        ) : (
          <p className="text-[12px] text-tenue">Solo un usuario con permiso «whatsapp.configurar» puede vincular el número.</p>
        )}

        {e === 'conectado' && puedeConfigurar ? (
          <div className="flex flex-wrap items-end gap-2 border-t border-borde pt-3">
            <Field etiqueta="Enviar mensaje de prueba a" htmlFor="wa-prueba">
              <Input id="wa-prueba" value={numeroPrueba} onChange={(ev) => setNumeroPrueba(ev.target.value)} placeholder="0981 123 456" inputMode="tel" />
            </Field>
            <Boton onClick={probar} disabled={ocupado || !numeroPrueba.trim()}>
              Enviar prueba
            </Boton>
          </div>
        ) : null}
      </div>
    </Seccion>
  );
}
