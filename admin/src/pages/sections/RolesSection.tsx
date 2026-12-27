import { Box } from "@mui/material";
import { SectionHeader } from "../../biglietteria/components/panel";
import RolesManagement from "../../components/RolesManagement";

interface RolesSectionProps {
    userPermissions: string[] | undefined;
}

export default function RolesSection({ userPermissions }: RolesSectionProps) {
    return (
        <Box>
            <SectionHeader title="Ruoli e permessi" intro="Ogni ruolo è un insieme di permessi: assegnalo agli utenti dalla sezione Utenti." />
            <RolesManagement userPermissions={userPermissions} />
        </Box>
    );
}
