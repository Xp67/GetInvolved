import { buildProfileConfig } from "@shared/profileSections";

import PersonalInfo from "../PersonalInfo";
import Affiliations from "../Affiliations";
import MyTickets from "../MyTickets";
import DevOnboarding from "../DevOnboarding";

// Nomi brevi per le tab del sito; prima i biglietti, il motivo per cui si apre il profilo.
const LABELS: Record<string, string> = {
    my_tickets: "I miei biglietti",
    personal_info: "Dati personali",
    affiliated_users: "Area PR",
    dev_onboarding: "Anteprima onboarding",
};
const ORDER = ["my_tickets", "personal_info", "affiliated_users"];
const rank = (id: string) => (ORDER.includes(id) ? ORDER.indexOf(id) : ORDER.length);

export const ProfileConfig = buildProfileConfig("client", {
    PersonalInfo,
    Affiliations,
    MyTickets,
    DevOnboarding,
})
    .map((s) => ({ ...s, label: LABELS[s.id] ?? s.label }))
    .sort((a, b) => rank(a.id) - rank(b.id));
