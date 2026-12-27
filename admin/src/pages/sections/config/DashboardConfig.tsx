import EventIcon from "@mui/icons-material/Event";
import PeopleIcon from "@mui/icons-material/People";
import SecurityIcon from "@mui/icons-material/Security";
// --- biglietteria ---
import QrCodeScannerIcon from "@mui/icons-material/QrCodeScanner";
import ReceiptLongIcon from "@mui/icons-material/ReceiptLong";
import BarChartIcon from "@mui/icons-material/BarChart";
import PaymentsIcon from "@mui/icons-material/Payments";
// --- fine biglietteria ---

import EventsSection from "../Events";
import UsersSection from "../UsersSection";
import RolesSection from "../RolesSection";
// --- biglietteria ---
import CheckIn from "../CheckIn";
import OrdersSection from "../../../biglietteria/sections/OrdersSection";
import SalesSection from "../../../biglietteria/sections/SalesSection";
import PaymentsSection from "../../../biglietteria/sections/PaymentsSection";
// --- fine biglietteria ---
import { canAccessSection } from "../../../utils/permissionUtils";
// --- programma PR ---
import CampaignIcon from "@mui/icons-material/Campaign";
import PrProgram from "../PrProgram";
// --- fine programma PR ---
// --- vetrina ---
import StorefrontIcon from "@mui/icons-material/Storefront";
import VetrinaSection from "../../../vetrina/VetrinaSection";
// --- fine vetrina ---
// --- chi siamo ---
import HistoryEduIcon from "@mui/icons-material/HistoryEdu";
import ChiSiamoSection from "../../../chisiamo/ChiSiamoSection";
// --- fine chi siamo ---
// --- statistiche ---
import InsightsIcon from "@mui/icons-material/Insights";
import StatisticheSection from "../../../statistiche/StatisticheSection";
// --- fine statistiche ---
// --- servizi ELEFIX ---
import ExtensionIcon from "@mui/icons-material/Extension";
import ServiziSection from "../../../elefix/ServiziSection";
// --- fine servizi ELEFIX ---
// --- add-on documenti ---
import RequestQuoteIcon from "@mui/icons-material/RequestQuote";
import AccountBalanceIcon from "@mui/icons-material/AccountBalance";
import DrawIcon from "@mui/icons-material/Draw";
import ReceiptIcon from "@mui/icons-material/Receipt";
import FattureSection from "../../../documenti/FattureSection";
import BonificiSection from "../../../documenti/BonificiSection";
import LiberatorieSection from "../../../documenti/LiberatorieSection";
import SpeseSection from "../../../documenti/SpeseSection";
// --- fine add-on documenti ---
// --- comunicazione ---
import CampaignOutlinedIcon from "@mui/icons-material/NotificationsActiveOutlined";
import ComunicazioneSection from "../../../comunicazione/ComunicazioneSection";
// --- fine comunicazione ---

// shortLabel: etichetta della barra in basso sul telefono.
export const DashboardConfig = (user: any) => [
    {
        id: 'eventi',
        shortLabel: 'Eventi',
        label: 'Eventi',
        icon: <EventIcon />,
        component: EventsSection,
        show: canAccessSection(user, 'eventi')
    },
    // --- vetrina ---
    {
        id: 'vetrina',
        shortLabel: 'Vetrina',
        label: 'Vetrina del sito',
        icon: <StorefrontIcon />,
        component: VetrinaSection,
        show: canAccessSection(user, 'vetrina')
    },
    // --- fine vetrina ---
    // --- chi siamo ---
    {
        id: 'chisiamo',
        shortLabel: 'Chi siamo',
        label: 'Chi siamo',
        icon: <HistoryEduIcon />,
        component: ChiSiamoSection,
        show: canAccessSection(user, 'chisiamo')
    },
    // --- fine chi siamo ---
    // --- comunicazione ---
    {
        id: 'comunicazione',
        shortLabel: 'Avvisi',
        label: 'Avvisi e app',
        icon: <CampaignOutlinedIcon />,
        component: ComunicazioneSection,
        show: canAccessSection(user, 'comunicazione')
    },
    // --- fine comunicazione ---
    {
        id: 'utenti',
        shortLabel: 'Utenti',
        label: 'Utenti',
        icon: <PeopleIcon />,
        component: UsersSection,
        show: canAccessSection(user, 'utenti')
    },
    {
        id: 'ruoli',
        shortLabel: 'Ruoli',
        label: 'Ruoli e permessi',
        icon: <SecurityIcon />,
        component: RolesSection,
        show: canAccessSection(user, 'ruoli')
    },
    // --- programma PR ---
    {
        id: 'pr',
        shortLabel: 'PR',
        label: 'Programma PR',
        icon: <CampaignIcon />,
        component: PrProgram,
        show: canAccessSection(user, 'pr')
    },
    // --- fine programma PR ---
    // --- biglietteria ---
    // Permessi in permissionsConfig.ts (scanner, ordini, vendite, pagamenti).
    {
        id: 'scanner',
        shortLabel: 'Scanner',
        label: 'Scanner ingresso',
        icon: <QrCodeScannerIcon />,
        component: CheckIn,
        show: canAccessSection(user, 'scanner')
    },
    {
        id: 'ordini',
        shortLabel: 'Ordini',
        label: 'Ordini e rimborsi',
        icon: <ReceiptLongIcon />,
        component: OrdersSection,
        show: canAccessSection(user, 'ordini')
    },
    {
        id: 'vendite',
        shortLabel: 'Vendite',
        label: 'Vendite',
        icon: <BarChartIcon />,
        component: SalesSection,
        show: canAccessSection(user, 'vendite')
    },
    {
        id: 'pagamenti',
        shortLabel: 'Pagamenti',
        label: 'Pagamenti',
        icon: <PaymentsIcon />,
        component: PaymentsSection,
        show: canAccessSection(user, 'pagamenti')
    },
    // --- fine biglietteria ---
    // --- statistiche ---
    {
        id: 'statistiche',
        shortLabel: 'Statistiche',
        label: 'Statistiche',
        icon: <InsightsIcon />,
        component: StatisticheSection,
        show: canAccessSection(user, 'statistiche')
    },
    // --- fine statistiche ---
    // --- servizi ELEFIX ---
    {
        id: 'servizi',
        shortLabel: 'Servizi',
        label: 'Servizi ELEFIX',
        icon: <ExtensionIcon />,
        component: ServiziSection,
        show: canAccessSection(user, 'servizi')
    },
    // --- fine servizi ELEFIX ---
    // --- add-on documenti (SDI, Open Banking, Firma, AI) ---
    {
        id: 'bonifici',
        shortLabel: 'Bonifici',
        label: 'Bonifici',
        icon: <AccountBalanceIcon />,
        component: BonificiSection,
        show: canAccessSection(user, 'bonifici')
    },
    {
        id: 'fatture',
        shortLabel: 'Fatture',
        label: 'Fatture',
        icon: <RequestQuoteIcon />,
        component: FattureSection,
        show: canAccessSection(user, 'fatture')
    },
    {
        id: 'liberatorie',
        shortLabel: 'Liberatorie',
        label: 'Liberatorie',
        icon: <DrawIcon />,
        component: LiberatorieSection,
        show: canAccessSection(user, 'liberatorie')
    },
    {
        id: 'spese',
        shortLabel: 'Spese',
        label: "Spese dell'evento",
        icon: <ReceiptIcon />,
        component: SpeseSection,
        show: canAccessSection(user, 'spese')
    },
    // --- fine add-on documenti ---
];
