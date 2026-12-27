import { useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import api from '../api';
import { Snackbar, Alert, CircularProgress, useTheme, useMediaQuery } from '@mui/material';
import AppSidebar from '../components/Sidebar';
import { ProfileConfig } from './sections/config/ProfileConfig';
import { useProfilePage } from '@shared/hooks/useProfilePage';
import { isStaffMember, STAFF_PANEL_URL } from '../auth/redirect';
import '../account.css';

const INITIAL_PROFILE = {
    username: '', email: '', first_name: '', last_name: '', phone_number: '', bio: '',
    avatar: null as string | null, affiliate_code: '', affiliated_to_username: null as string | null,
    affiliation_date: null as string | null, all_permissions: [] as string[],
    is_staff_member: false,
};

function Profile() {
    const theme = useTheme();
    const isMobile = useMediaQuery(theme.breakpoints.down('md'));

    const {
        profile, setProfile, loading,
        activeSection, setActiveSection,
        message, setMessage,
        openSnackbar, setOpenSnackbar,
    } = useProfilePage(INITIAL_PROFILE, (setProfile, setLoading) => {
        api.get('/api/user/profile/').then(res => {
            const d = res.data;
            setProfile({
                username: d.username || '', email: d.email || '', first_name: d.first_name || '',
                last_name: d.last_name || '', phone_number: d.phone_number || '', bio: d.bio || '',
                avatar: d.avatar || null, affiliate_code: d.affiliate_code || '',
                affiliated_to_username: d.affiliated_to_username || null, affiliation_date: d.affiliation_date || null,
                all_permissions: d.all_permissions || [],
                is_staff_member: isStaffMember(d),
            });
            setLoading(false);
        }).catch(() => setLoading(false));
    });

    // Si apre sui biglietti, il motivo per cui si viene qui, o sulla sezione di ?sezione= (es. amici).
    const [searchParams] = useSearchParams();
    const sezione = searchParams.get('sezione');
    useEffect(() => {
        setActiveSection(sezione && ProfileConfig.some((s) => s.id === sezione) ? sezione : 'my_tickets');
    }, [setActiveSection, sezione]);

    if (loading) return (
        <div className="acc" style={{ display: 'flex', justifyContent: 'center', alignItems: 'center' }} role="status" aria-label="Caricamento del profilo">
            <CircularProgress sx={{ color: 'var(--a-ink)' }} />
        </div>
    );

    const filteredConfig = ProfileConfig;
    const ActiveComponent = filteredConfig.find(s => s.id === activeSection)?.component;

    const changeSection = (id: string) => {
        setActiveSection(id);
        window.scrollTo({ top: 0 });
    };

    return (
        <div className="acc acc-profile">
            <AppSidebar title="Il tuo profilo" items={filteredConfig} activeItem={activeSection} onItemChange={changeSection}
                links={profile.is_staff_member ? [{ label: 'Pannello staff', href: STAFF_PANEL_URL }] : []} />
            <div className="acc-profile__main">
                <div className="acc-profile__inner">
                    {ActiveComponent && (
                        <ActiveComponent
                            profile={profile}
                            setProfile={setProfile}
                            setMessage={setMessage}
                            setOpenSnackbar={setOpenSnackbar}
                            isMobile={isMobile}
                            showInviteLink={true}
                        />
                    )}
                </div>
            </div>

            <Snackbar open={openSnackbar} autoHideDuration={4000} onClose={() => setOpenSnackbar(false)} anchorOrigin={{ vertical: 'bottom', horizontal: 'center' }}>
                <Alert onClose={() => setOpenSnackbar(false)} severity={message.type} variant="filled" sx={{ width: '100%' }}>{message.text}</Alert>
            </Snackbar>
        </div>
    );
}

export default Profile;
