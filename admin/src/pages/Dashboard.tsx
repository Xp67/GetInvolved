import { useState, useEffect } from "react";
import { useNavigate, useSearchParams } from "react-router-dom";
import api from "../api";
import { hasPermission as checkPermission } from "../utils/permissionUtils";
import PanelShell from "../components/shell/PanelShell";
import { usePanelSession } from "../components/shell/usePanelSession";
import { DashboardConfig } from "./sections/config/DashboardConfig";

function Dashboard() {
    const navigate = useNavigate();
    const [searchParams, setSearchParams] = useSearchParams();
    // ?section= apre una sezione precisa (es. pagamenti dal link nelle email di Stripe);
    // la sezione sta nell'indirizzo, così il guscio ci arriva anche da altre pagine.
    const currentSection = searchParams.get('section') || 'eventi';
    const setCurrentSection = (section: string, replace = false) =>
        setSearchParams((prev) => {
            const next = new URLSearchParams(prev);
            next.set('section', section);
            if (section !== 'eventi') next.delete('filter');
            return next;
        }, { replace });
    const { user, loading } = usePanelSession();

    // Event state for events section (passed as props)
    const [events, setEvents] = useState<any[]>([]);
    const [eventFilter, setEventFilter] = useState(searchParams.get('filter') || 'active');

    const config = DashboardConfig(user);
    const activeSection = config.find(s => s.id === currentSection);
    const ActiveComponent = activeSection?.show ? activeSection.component : undefined;

    // Sezione non visibile con i permessi dell'utente: si passa alla prima visibile
    useEffect(() => {
        if (loading || !user) return;
        const visible = config.filter(s => s.show);
        if (visible.length && !visible.some(s => s.id === currentSection)) setCurrentSection(visible[0].id, true);
    }, [loading, user, currentSection]); // eslint-disable-line react-hooks/exhaustive-deps

    useEffect(() => {
        if (currentSection === 'eventi' && user) {
            getEvents();
        }
    }, [currentSection, user]); // eslint-disable-line react-hooks/exhaustive-deps

    const getEvents = () => {
        api
            .get("/api/event/")
            .then((res) => res.data)
            .then((data) => setEvents(data))
            .catch((error) => console.error(error));
    };

    const hasPermission = (perm: string) => checkPermission(user, perm);

    return (
        <PanelShell active={currentSection} onSelect={(id) => { setCurrentSection(id); window.scrollTo(0, 0); }}>
            {ActiveComponent && (
                <ActiveComponent
                    events={events}
                    user={user}
                    hasPermission={hasPermission}
                    getEvents={getEvents}
                    eventFilter={eventFilter}
                    setEventFilter={setEventFilter}
                    navigate={navigate}
                    userPermissions={user?.all_permissions}
                />
            )}
        </PanelShell>
    );
}

export default Dashboard;
