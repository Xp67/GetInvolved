import api from "../api";
import PageHeader from "../components/shell/PageHeader";
import { Box, Snackbar, Alert, CircularProgress, useTheme, useMediaQuery, Tabs, Tab } from "@mui/material";
import { ProfileConfig } from "./sections/config/ProfileConfig";
import { useProfilePage } from "@shared/hooks/useProfilePage";
import AvvioAutomatico from "../comunicazione/AvvioAutomatico";

const INITIAL_PROFILE = {
    username: "", email: "", first_name: "", last_name: "", phone_number: "", bio: "",
    avatar: null as string | null, affiliate_code: "", affiliated_to_username: null as string | null,
    affiliation_date: null as string | null,
    all_permissions: [] as string[],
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
        api.get("/api/user/profile/").then((res) => {
            const d = res.data;
            setProfile({
                username: d.username || "", email: d.email || "", first_name: d.first_name || "",
                last_name: d.last_name || "", phone_number: d.phone_number || "", bio: d.bio || "",
                avatar: d.avatar || null, affiliate_code: d.affiliate_code || "",
                affiliated_to_username: d.affiliated_to_username || null, affiliation_date: d.affiliation_date || null,
                all_permissions: d.all_permissions || [],
            });
            setLoading(false);
        }).catch(() => setLoading(false));
    });

    if (loading) return (
        <Box sx={{ display: 'flex', justifyContent: 'center', alignItems: 'center', height: '60vh' }}>
            <CircularProgress />
        </Box>
    );

    const filteredConfig = ProfileConfig;
    const ActiveComponent = filteredConfig.find(s => s.id === activeSection)?.component;

    return (
        <>
            <PageHeader title="Profilo" subtitle={profile.email || undefined} />
            {/* --- comunicazione --- solo nell'app per Windows (§31.5) */}
            <AvvioAutomatico />
            {filteredConfig.length > 1 && (
                <Tabs value={activeSection} onChange={(_, v) => setActiveSection(v)} variant="scrollable" allowScrollButtonsMobile
                    aria-label="Sezioni del profilo"
                    sx={{ mb: 3, borderBottom: '1px solid', borderColor: 'divider', minHeight: 44, '& .MuiTab-root': { minHeight: 44, textTransform: 'none', fontWeight: 600 } }}>
                    {filteredConfig.map((s) => <Tab key={s.id} value={s.id} label={s.label} />)}
                </Tabs>
            )}
            {ActiveComponent && (
                <ActiveComponent
                    profile={profile}
                    setProfile={setProfile}
                    setMessage={setMessage}
                    setOpenSnackbar={setOpenSnackbar}
                    isMobile={isMobile}
                />
            )}
            <Snackbar open={openSnackbar} autoHideDuration={4000} onClose={() => setOpenSnackbar(false)} anchorOrigin={{ vertical: 'top', horizontal: 'right' }}>
                <Alert onClose={() => setOpenSnackbar(false)} severity={message.type} variant="filled" sx={{ width: '100%' }}>{message.text}</Alert>
            </Snackbar>
        </>
    );
}

export default Profile;
