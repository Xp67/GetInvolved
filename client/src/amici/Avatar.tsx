import type { Persona } from './api';

/** La foto o l'iniziale del nickname: l'unica immagine che si vede degli altri. */
export default function Avatar({ p, grande = false }: { p: Persona; grande?: boolean }) {
    const classe = `ami-avatar${grande ? ' ami-avatar--grande' : ''}`;
    if (p.avatar) return <img className={classe} src={p.avatar} alt="" loading="lazy" />;
    return <span className={classe} aria-hidden="true">{(p.nickname?.trim()[0] ?? '?').toUpperCase()}</span>;
}
