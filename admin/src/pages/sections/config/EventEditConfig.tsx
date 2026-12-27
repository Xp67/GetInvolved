import InfoIcon from '@mui/icons-material/Info';
import ConfirmationNumberIcon from '@mui/icons-material/ConfirmationNumber';
import QrCodeScannerIcon from '@mui/icons-material/QrCodeScanner';
import ScheduleIcon from '@mui/icons-material/Schedule';
// --- biglietteria ---
import ReceiptLongIcon from '@mui/icons-material/ReceiptLong';
import BarChartIcon from '@mui/icons-material/BarChart';
// --- fine biglietteria ---
// --- giochi ---
import SportsEsportsIcon from '@mui/icons-material/SportsEsports';
import GiochiSection from "../../../giochi/GiochiSection";
// --- fine giochi ---

import GeneralInfo from "../GeneralInfo";
import Ticketing from "../Ticketing";
import CheckIn from "../CheckIn";
import ProgramSection from "../ProgramSection";
// --- biglietteria ---
import OrdersSection from "../../../biglietteria/sections/OrdersSection";
import SalesSection from "../../../biglietteria/sections/SalesSection";
import { canAccessSection } from "../../../utils/permissionUtils";

// L'organizzatore dell'evento (e il Super Admin) può sempre tutto sul suo evento
// (docs/API_BIGLIETTERIA.md, sezione 3); gli altri secondo i permessi.
const ticketingSection = (user: any, event: any, section: string) =>
    !user || !event || event.organizer === user.id || canAccessSection(user, section);
// --- fine biglietteria ---

export const EventEditConfig = (user?: any, event?: any) => [
    {
        id: 'general',
        label: 'Info Generali',
        icon: <InfoIcon />,
        component: GeneralInfo,
        show: true
    },
    {
        id: 'program',
        label: 'Programma della serata',
        icon: <ScheduleIcon />,
        component: ProgramSection,
        show: true
    },
    {
        id: 'tickets',
        label: 'Ticketing',
        icon: <ConfirmationNumberIcon />,
        component: Ticketing,
        show: true
    },
    // --- biglietteria ---
    {
        id: 'checkin',
        label: 'Scanner ingresso',
        icon: <QrCodeScannerIcon />,
        component: CheckIn,
        show: ticketingSection(user, event, 'scanner')
    },
    {
        id: 'ordini',
        label: 'Ordini e rimborsi',
        icon: <ReceiptLongIcon />,
        component: OrdersSection,
        show: ticketingSection(user, event, 'ordini')
    },
    {
        id: 'vendite',
        label: 'Vendite',
        icon: <BarChartIcon />,
        component: SalesSection,
        show: ticketingSection(user, event, 'vendite')
    },
    // --- fine biglietteria ---
    // --- giochi ---
    // I giochi e gli obiettivi di comunità dell'evento: permesso games.manage (solo Super Admin in partenza).
    {
        id: 'giochi',
        label: 'Giochi',
        icon: <SportsEsportsIcon />,
        component: GiochiSection,
        show: !!user && canAccessSection(user, 'giochi')
    },
    // --- fine giochi ---
];
