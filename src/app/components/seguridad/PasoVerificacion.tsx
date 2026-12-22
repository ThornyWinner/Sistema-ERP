/**
 * PasoVerificacion.tsx — Segundo paso del inicio de sesión (verificación en dos pasos).
 *
 * Lo muestra Login cuando la contraseña ya fue correcta y falta el código:
 *  - "verificar": la cuenta ya tiene la verificación; se escribe el código de 6 dígitos
 *    de la app de autenticación.
 *  - "activar": primera vez (obligatoria para el administrador primario). Se escanea el
 *    QR con la app del teléfono y se confirma con el primer código.
 * Al terminar llama a onListo (AuthContext.completarMfa). "Salir" cierra la sesión.
 */
import { useEffect, useRef, useState } from 'react';
import { AlertCircle, KeyRound, ShieldCheck, Smartphone } from 'lucide-react';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../ui/card';
import { comprobarCodigo, iniciarActivacion, verificarCodigo, type ActivacionMfa, type PasoMfa } from '../../lib/mfa';

interface Props {
  paso: PasoMfa;
  onListo: () => Promise<void>;
  onSalir: () => void;
}

export default function PasoVerificacion({ paso, onListo, onSalir }: Props) {
  const [codigo, setCodigo] = useState('');
  const [error, setError] = useState('');
  const [enviando, setEnviando] = useState(false);
  const [activacion, setActivacion] = useState<ActivacionMfa | null>(null);
  const [verClave, setVerClave] = useState(false);
  const pedido = useRef(false);

  // Activar: generar el QR una sola vez (StrictMode monta dos veces en desarrollo).
  useEffect(() => {
    if (paso !== 'activar' || pedido.current) return;
    pedido.current = true;
    iniciarActivacion()
      .then(setActivacion)
      .catch((e) => setError(e instanceof Error ? e.message : 'No se pudo preparar la activación'));
  }, [paso]);

  const enviar = async (e: React.SyntheticEvent) => {
    e.preventDefault();
    if (codigo.length !== 6) { setError('El código tiene 6 dígitos'); return; }
    setError('');
    setEnviando(true);
    try {
      if (paso === 'activar') {
        if (!activacion) throw new Error('Espera a que aparezca el código QR');
        await comprobarCodigo(activacion.factorId, codigo);
      } else {
        await verificarCodigo(codigo);
      }
      await onListo();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo comprobar el código');
      setCodigo('');
    } finally {
      setEnviando(false);
    }
  };

  return (
    <Card>
      <CardHeader>
        <CardTitle className="flex items-center gap-2">
          <ShieldCheck className="w-5 h-5 text-[#059669]" />
          {paso === 'activar' ? 'Activa la verificación en dos pasos' : 'Verificación en dos pasos'}
        </CardTitle>
        <CardDescription>
          {paso === 'activar'
            ? 'Tu cuenta de administrador necesita un código del teléfono además de la contraseña. Así nadie más puede entrar con ella aunque conozca tu contraseña.'
            : 'Abre la app de autenticación de tu teléfono y escribe el código de 6 dígitos.'}
        </CardDescription>
      </CardHeader>
      <CardContent>
        <form onSubmit={enviar} className="space-y-4">
          {paso === 'activar' && (
            <ol className="space-y-3 text-sm">
              <li className="flex gap-2">
                <Smartphone className="w-4 h-4 mt-0.5 flex-shrink-0 text-muted-foreground" />
                <span>
                  <strong className="font-medium">1.</strong> Instala en tu teléfono <strong className="font-medium">Google Authenticator</strong> o{' '}
                  <strong className="font-medium">Microsoft Authenticator</strong> (gratis, en la tienda de apps).
                </span>
              </li>
              <li className="flex gap-2">
                <KeyRound className="w-4 h-4 mt-0.5 flex-shrink-0 text-muted-foreground" />
                <span>
                  <strong className="font-medium">2.</strong> En la app toca «Agregar» o «+» y escanea este código:
                </span>
              </li>
              <li className="flex flex-col items-center gap-2">
                {activacion ? (
                  <img src={activacion.qr} alt="Código QR para la app de autenticación" className="w-48 h-48 bg-white p-2 rounded-lg border" />
                ) : (
                  !error && <div className="w-48 h-48 rounded-lg border bg-muted animate-pulse" aria-label="Preparando el código QR" />
                )}
                {activacion && (
                  <button type="button" className="text-xs text-muted-foreground underline" onClick={() => setVerClave((v) => !v)}>
                    {verClave ? 'Ocultar clave' : '¿No puedes escanear? Escribe la clave a mano'}
                  </button>
                )}
                {activacion && verClave && (
                  <code className="text-xs break-all bg-muted px-2 py-1 rounded select-all">{activacion.secreto}</code>
                )}
              </li>
              <li>
                <strong className="font-medium">3.</strong> Escribe el código de 6 dígitos que aparece en la app:
              </li>
            </ol>
          )}

          {error && (
            <div className="flex items-center gap-2 text-sm text-red-600 bg-red-50 dark:text-red-400 dark:bg-red-500/10 px-3 py-2 rounded-lg" role="alert">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="space-y-2">
            <Label htmlFor="codigo-mfa">Código</Label>
            <Input
              id="codigo-mfa"
              inputMode="numeric"
              autoComplete="one-time-code"
              autoFocus
              maxLength={6}
              placeholder="000000"
              value={codigo}
              onChange={(e) => setCodigo(e.target.value.replace(/\D/g, '').slice(0, 6))}
              className="text-center text-2xl tracking-[0.5em] h-14"
              aria-describedby="ayuda-codigo"
            />
            <p id="ayuda-codigo" className="text-xs text-muted-foreground">
              El código cambia cada 30 segundos. Si te marca incorrecto, escribe el nuevo.
            </p>
          </div>

          <Button type="submit" className="w-full bg-[#059669] hover:bg-[#047857]" disabled={enviando || codigo.length !== 6}>
            {enviando ? 'Comprobando…' : paso === 'activar' ? 'Activar y entrar' : 'Entrar'}
          </Button>
          <Button type="button" variant="ghost" className="w-full" onClick={onSalir} disabled={enviando}>
            Salir
          </Button>
          {paso === 'verificar' && (
            <p className="text-xs text-muted-foreground text-center">
              ¿Perdiste o cambiaste tu teléfono? Pide a otro administrador primario que restablezca tu verificación desde la Bitácora.
            </p>
          )}
        </form>
      </CardContent>
    </Card>
  );
}
