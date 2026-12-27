import React, { useRef, useState } from 'react';
import api from '@shared/apiClient';
import Field from '../../components/form/Field';

type Msg = { type: 'success' | 'error'; text: string };

interface PersonalInfoProps {
    profile: any;
    setProfile: (p: any) => void;
    setMessage: (m: Msg) => void;
    setOpenSnackbar: (v: boolean) => void;
    [key: string]: any;
}

/** Dati personali del sito: stesse chiamate di @shared/sections/PersonalInfo, aspetto delle pagine account. */
export default function PersonalInfo({ profile, setProfile, setMessage, setOpenSnackbar }: PersonalInfoProps) {
    const fileInputRef = useRef<HTMLInputElement>(null);
    const [saving, setSaving] = useState(false);
    const notify = (type: Msg['type'], text: string) => { setMessage({ type, text }); setOpenSnackbar(true); };
    const set = (key: string) => (e: React.ChangeEvent<HTMLInputElement | HTMLTextAreaElement>) =>
        setProfile({ ...profile, [key]: e.target.value });

    const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
        const file = e.target.files?.[0];
        if (!file) return;
        if (file.size > 2 * 1024 * 1024) {
            notify('error', "L'immagine è troppo grande. Massimo 2MB.");
            return;
        }
        const formData = new FormData();
        formData.append('avatar', file);
        api.patch('/api/user/profile/', formData, { headers: { 'Content-Type': 'multipart/form-data' } })
            .then((res: any) => {
                setProfile({ ...profile, avatar: res.data.avatar });
                notify('success', 'Immagine del profilo aggiornata!');
            })
            .catch(() => notify('error', "Errore durante il caricamento dell'immagine."));
    };

    const handleUpdate = (e: React.FormEvent) => {
        e.preventDefault();
        setSaving(true);
        const { avatar: _avatar, email: _email, is_staff_member: _staff, ...updateData } = profile;
        api.patch('/api/user/profile/', updateData)
            .then(() => notify('success', 'Profilo aggiornato con successo!'))
            .catch(() => notify('error', "Errore durante l'aggiornamento."))
            .finally(() => setSaving(false));
    };

    const initial = (profile.first_name?.[0] || profile.username?.[0] || profile.email?.[0] || '?').toUpperCase();

    return (
        <form onSubmit={handleUpdate} noValidate>
            <header className="acc-section-head">
                <h1 className="acc-h1">Dati personali</h1>
                <p className="acc-lead">Nome e cognome compaiono già compilati quando compri un biglietto.</p>
            </header>

            <div className="acc-stack-lg">
                <div className="acc-avatar">
                    {profile.avatar
                        ? <img className="acc-avatar__img" src={profile.avatar} alt="La tua foto del profilo" />
                        : <span className="acc-avatar__img" aria-hidden="true">{initial}</span>}
                    <div>
                        <button type="button" className="acc-btn acc-btn--ghost acc-btn--small" onClick={() => fileInputRef.current?.click()}>
                            Cambia la foto
                        </button>
                        <p className="acc-muted acc-small" style={{ marginTop: 'var(--s-1)' }}>JPG, PNG o GIF. Massimo 2MB.</p>
                        <input type="file" ref={fileInputRef} hidden accept="image/*" onChange={handleFileChange} />
                    </div>
                </div>

                <div className="acc-stack" style={{ maxWidth: 720 }}>
                    <div className="acc-grid-2">
                        <Field label="Nome" autoComplete="given-name" value={profile.first_name || ''} onChange={set('first_name')} />
                        <Field label="Cognome" autoComplete="family-name" value={profile.last_name || ''} onChange={set('last_name')} />
                    </div>
                    <div className="acc-grid-2">
                        <Field label="Username" autoComplete="username" value={profile.username || ''} onChange={set('username')} />
                        <Field label="Email" type="email" disabled value={profile.email || ''} hint="L'email non si può cambiare." />
                    </div>
                    <Field label="Telefono" type="tel" autoComplete="tel" inputMode="tel" value={profile.phone_number || ''} onChange={set('phone_number')} />
                    <Field label="Bio" multiline rows={3} value={profile.bio || ''} onChange={set('bio')} placeholder="Raccontaci qualcosa di te" />
                    <div>
                        <button type="submit" className="acc-btn" disabled={saving}>
                            {saving ? 'Salvataggio...' : 'Salva le modifiche'}
                        </button>
                    </div>
                </div>
            </div>
        </form>
    );
}
