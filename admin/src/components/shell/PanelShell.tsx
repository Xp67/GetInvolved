// Guscio del pannello (/gestione/), regole in docs/DESIGN.md:
// desktop >= 1200 barra laterale scura di 240px con l'evento corrente in testa,
// tablet 768-1199 rail di 72px con icone e tooltip, telefono barra in basso con
// 4 voci + "Altro". Le voci sono quelle di DashboardConfig, filtrate per permessi.
import React, { useState } from "react";
import { useLocation, useNavigate } from "react-router-dom";
import {
    Box, ButtonBase, CircularProgress, Drawer, List, ListItemButton, ListItemIcon, ListItemText,
    Tooltip, Typography, useMediaQuery, useTheme,
} from "@mui/material";
import PersonOutlineIcon from "@mui/icons-material/PersonOutline";
import OpenInNewIcon from "@mui/icons-material/OpenInNew";
import LogoutIcon from "@mui/icons-material/Logout";
import MoreHorizIcon from "@mui/icons-material/MoreHoriz";
import { panelColors } from "@shared/design/panelTheme";
import { DashboardConfig } from "../../pages/sections/config/DashboardConfig";
import { canAccessPosition, type AppUser } from "../../utils/permissionUtils";
import { usePanelSession, type PanelEvent } from "./usePanelSession";
import { siteUrl } from "./siteLinks";
import StaffOnly from "./StaffOnly";

export const SIDE_WIDTH = 240;
export const RAIL_WIDTH = 72;
export const BOTTOM_BAR_HEIGHT = 64;

// Le quattro voci della barra in basso del telefono, in ordine di priorità.
const PHONE_PRIORITY = ["eventi", "ordini", "scanner", "vendite", "pagamenti", "vetrina", "chisiamo", "utenti", "pr", "ruoli", "statistiche", "servizi"];

interface NavItem {
    id: string;
    label: string;
    shortLabel?: string;
    icon: React.ReactNode;
    show?: boolean;
}

interface PanelShellProps {
    /** Voce attiva; se manca si ricava dal percorso (pagine evento = "eventi"). */
    active?: string;
    /** Cambio sezione dentro la dashboard; senza, si naviga a /dashboard?section=. */
    onSelect?: (id: string) => void;
    children: React.ReactNode;
}

function isStaff(user: AppUser | null): boolean {
    if (!user) return false;
    const flag = (user as AppUser & { is_staff_member?: boolean }).is_staff_member;
    if (typeof flag === "boolean") return flag;
    return canAccessPosition(user, "dashboard");
}

const sideText = { color: panelColors.sideInk };
const sideMuted = "#9aa6ba"; // 6.4:1 su --p-side

export default function PanelShell({ active, onSelect, children }: PanelShellProps) {
    const theme = useTheme();
    const navigate = useNavigate();
    const location = useLocation();
    const isDesktop = useMediaQuery(theme.breakpoints.up("lg"), { noSsr: true });
    const isTablet = useMediaQuery(theme.breakpoints.between("md", "lg"), { noSsr: true });
    const isPhone = !isDesktop && !isTablet;
    const [moreOpen, setMoreOpen] = useState(false);
    const { user, event, loading } = usePanelSession();

    if (loading) {
        return (
            <Box sx={{ display: "grid", placeItems: "center", minHeight: "100dvh" }}>
                <CircularProgress aria-label="Caricamento" />
            </Box>
        );
    }
    if (!isStaff(user)) return <StaffOnly />;

    const items: NavItem[] = DashboardConfig(user).filter((i) => i.show !== false);
    const onProfile = location.pathname.startsWith("/profile");
    const current = active ?? (onProfile ? "__profile" : location.pathname.startsWith("/dashboard/eventi") ? "eventi" : "");

    const select = (id: string) => {
        setMoreOpen(false);
        if (onSelect) onSelect(id);
        else navigate(`/dashboard?section=${id}`);
    };
    const goProfile = () => { setMoreOpen(false); navigate("/profile"); };
    const goSite = () => { window.location.href = siteUrl("/"); };
    const logout = () => navigate("/logout");

    const userName = [user?.first_name, user?.last_name].filter(Boolean).join(" ") || user?.username || user?.email || "";

    // ---------- desktop: barra laterale ----------
    const sidebar = (
        <Box component="nav" aria-label="Pannello" sx={{
            position: "fixed", inset: "0 auto 0 0", width: SIDE_WIDTH, bgcolor: panelColors.side, ...sideText,
            display: "flex", flexDirection: "column", zIndex: theme.zIndex.appBar,
        }}>
            <EventHead event={event} />
            <List sx={{ px: 1.5, py: 1, flex: 1, overflowY: "auto" }}>
                {items.map((it) => (
                    <SideButton key={it.id} item={it} selected={current === it.id} onClick={() => select(it.id)} />
                ))}
            </List>
            <Box sx={{ borderTop: "1px solid rgba(223,229,239,0.14)", px: 1.5, py: 1.5 }}>
                <SideButton item={{ id: "__profile", label: userName || "Profilo", icon: <PersonOutlineIcon /> }}
                    selected={current === "__profile"} onClick={goProfile} />
                <SideButton item={{ id: "__site", label: "Vai al sito", icon: <OpenInNewIcon /> }} onClick={goSite} />
                <SideButton item={{ id: "__logout", label: "Esci", icon: <LogoutIcon /> }} onClick={logout} />
            </Box>
        </Box>
    );

    // ---------- tablet: rail ----------
    const rail = (
        <Box component="nav" aria-label="Pannello" sx={{
            position: "fixed", inset: "0 auto 0 0", width: RAIL_WIDTH, bgcolor: panelColors.side, ...sideText,
            display: "flex", flexDirection: "column", alignItems: "center", zIndex: theme.zIndex.appBar, py: 1.5,
        }}>
            <Tooltip title={event ? `Evento corrente: ${event.title}` : "Nessun evento pubblicato"} placement="right">
                <Box sx={{
                    width: 40, height: 40, borderRadius: "10px", display: "grid", placeItems: "center", mb: 1.5,
                    bgcolor: "rgba(223,229,239,0.12)", fontWeight: 760, fontStretch: "112%",
                }} aria-label={event ? `Evento corrente: ${event.title}` : "Nessun evento pubblicato"}>
                    {(event?.title || "G").trim().charAt(0).toUpperCase()}
                </Box>
            </Tooltip>
            <Box sx={{ flex: 1, display: "flex", flexDirection: "column", gap: 0.5, overflowY: "auto" }}>
                {items.map((it) => (
                    <RailButton key={it.id} label={it.label} icon={it.icon} selected={current === it.id} onClick={() => select(it.id)} />
                ))}
            </Box>
            <Box sx={{ display: "flex", flexDirection: "column", gap: 0.5, pt: 1, borderTop: "1px solid rgba(223,229,239,0.14)" }}>
                <RailButton label="Profilo" icon={<PersonOutlineIcon />} selected={current === "__profile"} onClick={goProfile} />
                <RailButton label="Vai al sito" icon={<OpenInNewIcon />} onClick={goSite} />
                <RailButton label="Esci" icon={<LogoutIcon />} onClick={logout} />
            </Box>
        </Box>
    );

    // ---------- telefono: barra in basso + Altro ----------
    const ranked = [...items].sort((a, b) => rank(a.id) - rank(b.id));
    const primary = ranked.slice(0, 4);
    const rest = items.filter((i) => !primary.includes(i));
    const moreActive = current === "__profile" || rest.some((i) => i.id === current);

    const phoneTop = (
        <Box component="header" sx={{
            position: "sticky", top: 0, zIndex: theme.zIndex.appBar, bgcolor: panelColors.side, ...sideText,
            px: 2, py: 1.25, minHeight: 52, display: "flex", flexDirection: "column", justifyContent: "center",
        }}>
            <Typography sx={{ fontSize: 12, color: sideMuted, lineHeight: 1.3 }}>Evento corrente</Typography>
            <Typography noWrap sx={{ fontWeight: 700, fontSize: 16, lineHeight: 1.3 }}>
                {event?.title || "Nessun evento pubblicato"}
            </Typography>
        </Box>
    );

    const bottomBar = (
        <Box component="nav" aria-label="Pannello" sx={{
            position: "fixed", left: 0, right: 0, bottom: 0, zIndex: theme.zIndex.appBar,
            bgcolor: panelColors.surface, borderTop: `1px solid ${panelColors.line}`,
            display: "grid", gridTemplateColumns: `repeat(${primary.length + 1}, 1fr)`,
            pb: "env(safe-area-inset-bottom)",
        }}>
            {primary.map((it) => (
                <TabButton key={it.id} label={it.shortLabel || it.label} icon={it.icon} selected={current === it.id} onClick={() => select(it.id)} />
            ))}
            <TabButton label="Altro" icon={<MoreHorizIcon />} selected={moreActive} onClick={() => setMoreOpen(true)} expanded={moreOpen} />
        </Box>
    );

    const moreDrawer = (
        <Drawer anchor="bottom" open={moreOpen} onClose={() => setMoreOpen(false)}
            slotProps={{ paper: { sx: { borderRadius: "10px 10px 0 0", border: 0, pb: "env(safe-area-inset-bottom)" } } }}>
            <Box sx={{ px: 2, pt: 2, pb: 1 }}>
                <Typography variant="h5" component="h2">Altro</Typography>
                {userName && <Typography variant="body2" color="text.secondary">{userName}</Typography>}
            </Box>
            <List sx={{ px: 1, pb: 1 }}>
                {rest.map((it) => (
                    <MoreRow key={it.id} label={it.label} icon={it.icon} selected={current === it.id} onClick={() => select(it.id)} />
                ))}
                <MoreRow label="Profilo" icon={<PersonOutlineIcon />} selected={current === "__profile"} onClick={goProfile} />
                <MoreRow label="Vai al sito" icon={<OpenInNewIcon />} onClick={goSite} />
                <MoreRow label="Esci" icon={<LogoutIcon />} onClick={logout} danger />
            </List>
        </Drawer>
    );

    const offset = isDesktop ? SIDE_WIDTH : isTablet ? RAIL_WIDTH : 0;

    return (
        <Box sx={{ minHeight: "100dvh", bgcolor: "background.default" }}>
            {isDesktop && sidebar}
            {isTablet && rail}
            {isPhone && phoneTop}
            <Box component="main" sx={{
                ml: `${offset}px`,
                px: { xs: 2, md: 3, lg: 4 },
                pt: { xs: 2, md: 3, lg: 4 },
                pb: isPhone ? `calc(${BOTTOM_BAR_HEIGHT + 24}px + env(safe-area-inset-bottom))` : 4,
            }}>
                <Box sx={{ maxWidth: 1200, width: "100%", mx: "auto" }}>{children}</Box>
            </Box>
            {isPhone && bottomBar}
            {isPhone && moreDrawer}
        </Box>
    );
}

function rank(id: string) {
    const i = PHONE_PRIORITY.indexOf(id);
    return i === -1 ? PHONE_PRIORITY.length : i;
}

function EventHead({ event }: { event: PanelEvent | null }) {
    return (
        <Box sx={{ px: 2.5, pt: 2.5, pb: 2, borderBottom: "1px solid rgba(223,229,239,0.14)" }}>
            <Typography sx={{ fontSize: 12, color: sideMuted, fontWeight: 600, mb: 1.5 }}>GetInvolved · gestione</Typography>
            <Typography sx={{ fontSize: 12, color: sideMuted }}>Evento corrente</Typography>
            <Typography sx={{
                fontWeight: 740, fontStretch: "112%", fontSize: 20, lineHeight: 1.2, mt: 0.25,
                overflowWrap: "anywhere", display: "-webkit-box", WebkitLineClamp: 3, WebkitBoxOrient: "vertical", overflow: "hidden",
            }}>
                {event?.title || "Nessun evento pubblicato"}
            </Typography>
        </Box>
    );
}

const sideHover = "rgba(223,229,239,0.08)";
const sideSelected = "rgba(223,229,239,0.14)";

function SideButton({ item, selected, onClick }: { item: NavItem; selected?: boolean; onClick: () => void }) {
    return (
        <ListItemButton onClick={onClick} selected={!!selected} aria-current={selected ? "page" : undefined}
            sx={{
                borderRadius: "4px", minHeight: 44, px: 1.5, mb: 0.25, color: panelColors.sideInk,
                position: "relative",
                "&:hover": { bgcolor: sideHover },
                "&.Mui-selected, &.Mui-selected:hover": { bgcolor: sideSelected, color: "#ffffff" },
                "&.Mui-selected::before": {
                    content: '""', position: "absolute", left: -12, top: 8, bottom: 8, width: 3,
                    borderRadius: "0 4px 4px 0", bgcolor: "#8fa3ff",
                },
                "&.Mui-focusVisible": { bgcolor: sideHover, boxShadow: "0 0 0 2px #8fa3ff" },
            }}>
            <ListItemIcon sx={{ minWidth: 36, color: "inherit", "& svg": { fontSize: 20 } }}>{item.icon}</ListItemIcon>
            <ListItemText primary={item.label} slotProps={{
                primary: { noWrap: true, sx: { fontSize: 14, fontWeight: selected ? 650 : 500 } },
            }} />
        </ListItemButton>
    );
}

function RailButton({ label, icon, selected, onClick }: { label: string; icon: React.ReactNode; selected?: boolean; onClick: () => void }) {
    return (
        <Tooltip title={label} placement="right">
            <ButtonBase onClick={onClick} aria-label={label} aria-current={selected ? "page" : undefined}
                sx={{
                    width: 48, height: 48, borderRadius: "10px", color: selected ? "#ffffff" : panelColors.sideInk,
                    bgcolor: selected ? sideSelected : "transparent",
                    "&:hover": { bgcolor: selected ? sideSelected : sideHover },
                    "&.Mui-focusVisible": { boxShadow: "0 0 0 2px #8fa3ff" },
                    "& svg": { fontSize: 22 },
                }}>
                {icon}
            </ButtonBase>
        </Tooltip>
    );
}

function TabButton({ label, icon, selected, onClick, expanded }: {
    label: string; icon: React.ReactNode; selected?: boolean; onClick: () => void; expanded?: boolean;
}) {
    return (
        <ButtonBase onClick={onClick} aria-current={selected ? "page" : undefined}
            aria-expanded={expanded === undefined ? undefined : expanded}
            sx={{
                height: BOTTOM_BAR_HEIGHT, display: "flex", flexDirection: "column", gap: 0.25, minWidth: 0, px: 0.5,
                color: selected ? panelColors.cobalt : panelColors.ink2,
                "& svg": { fontSize: 22 },
                "&.Mui-focusVisible": { boxShadow: "inset 0 0 0 2px #2f4fd6" },
            }}>
            <Box sx={{
                width: 48, height: 28, borderRadius: "999px", display: "grid", placeItems: "center",
                bgcolor: selected ? "rgba(47,79,214,0.12)" : "transparent",
            }}>{icon}</Box>
            <Typography component="span" noWrap sx={{ fontSize: 12, fontWeight: selected ? 650 : 500, maxWidth: "100%" }}>
                {label}
            </Typography>
        </ButtonBase>
    );
}

function MoreRow({ label, icon, selected, onClick, danger }: {
    label: string; icon: React.ReactNode; selected?: boolean; onClick: () => void; danger?: boolean;
}) {
    return (
        <ListItemButton onClick={onClick} selected={!!selected} aria-current={selected ? "page" : undefined}
            sx={{
                borderRadius: "4px", minHeight: 48, color: danger ? "error.main" : "text.primary",
                "&.Mui-selected": { bgcolor: "rgba(47,79,214,0.10)", color: "primary.main" },
            }}>
            <ListItemIcon sx={{ minWidth: 40, color: "inherit" }}>{icon}</ListItemIcon>
            <ListItemText primary={label} slotProps={{ primary: { sx: { fontWeight: 550 } } }} />
        </ListItemButton>
    );
}
