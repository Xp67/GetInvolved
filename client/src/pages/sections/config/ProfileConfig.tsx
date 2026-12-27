import GroupIcon from "@mui/icons-material/Group";
import { buildProfileConfig } from "@shared/profileSections";

import PersonalInfo from "../PersonalInfo";
import Affiliations from "../Affiliations";
import MyTickets from "../MyTickets";
import Amici from "../Amici";
import NotificationsIcon from "@mui/icons-material/NotificationsActive";
import Notifiche from "../Notifiche";

// Nomi brevi per le tab del sito; prima i biglietti, il motivo per cui si apre il profilo.
const LABELS: Record<string, string> = {
    my_tickets: "I miei biglietti",
    personal_info: "Dati personali",
    amici: "Amici",
    affiliated_users: "Area PR",
    notifiche: "Notifiche e app",
};
const ORDER = ["my_tickets", "amici", "personal_info", "notifiche", "affiliated_users"];
const rank = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);

export const ProfileConfig = buildProfileConfig("client", {
    PersonalInfo,
    Affiliations,
    MyTickets,
})
    // Amici (app backend/amici): solo nel sito, non nel pannello.
    .concat([{ id: "amici", label: "Amici", icon: <GroupIcon />, component: Amici as never }])
    // Notifiche e app (backend/comunicazione): WhatsApp e app Android, solo nel sito.
    .concat([{ id: "notifiche", label: "Notifiche e app", icon: <NotificationsIcon />, component: Notifiche as never }])
    .map((s) => ({ ...s, label: LABELS[s.id] ?? s.label }))
    .sort((a, b) => rank(a.id) - rank(b.id));
