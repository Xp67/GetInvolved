import GroupIcon from "@mui/icons-material/Group";
import { buildProfileConfig } from "@shared/profileSections";

import PersonalInfo from "../PersonalInfo";
import Affiliations from "../Affiliations";
import MyTickets from "../MyTickets";
import Amici from "../Amici";

// Nomi brevi per le tab del sito; prima i biglietti, il motivo per cui si apre il profilo.
const LABELS: Record<string, string> = {
    my_tickets: "I miei biglietti",
    personal_info: "Dati personali",
    amici: "Amici",
    affiliated_users: "Area PR",
};
const ORDER = ["my_tickets", "amici", "personal_info", "affiliated_users"];
const rank = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);

export const ProfileConfig = buildProfileConfig("client", {
    PersonalInfo,
    Affiliations,
    MyTickets,
})
    // Amici (app backend/amici): solo nel sito, non nel pannello.
    .concat([{ id: "amici", label: "Amici", icon: <GroupIcon />, component: Amici as never }])
    .map((s) => ({ ...s, label: LABELS[s.id] ?? s.label }))
    .sort((a, b) => rank(a.id) - rank(b.id));
