/**
 * GraficaDona.tsx — Gráfica de dona (recharts) del Dashboard.
 *
 * Va en su propio archivo para cargarse de forma diferida (React.lazy desde
 * secciones.tsx): recharts y sus dependencias pesan cerca de 600 kB y así no se
 * descargan en el login, la tableta del taller ni las páginas que no tienen gráficas.
 */
import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

export interface DatoDona {
  /** Identificador único del segmento (se usa como key). */
  tipo: string;
  name: string;
  value: number;
  color: string;
}

export default function GraficaDona({ datos }: { datos: DatoDona[] }) {
  return (
    <ResponsiveContainer width="100%" height={250}>
      <PieChart>
        <Pie data={datos} cx="50%" cy="50%" innerRadius={60} outerRadius={90} paddingAngle={5} dataKey="value">
          {datos.map((entry) => (
            <Cell key={entry.tipo} fill={entry.color} />
          ))}
        </Pie>
        <Tooltip />
      </PieChart>
    </ResponsiveContainer>
  );
}
