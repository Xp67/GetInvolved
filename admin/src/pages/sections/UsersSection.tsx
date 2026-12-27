import { Box } from "@mui/material";
import { SectionHeader } from "../../biglietteria/components/panel";
import UsersManagement from "../../components/UsersManagement";

interface UsersSectionProps {
    userPermissions: string[] | undefined;
}

export default function UsersSection({ userPermissions }: UsersSectionProps) {
    return (
        <Box>
            <SectionHeader title="Utenti e ruoli" intro="Chi può entrare nel pannello e con quale ruolo." />
            <UsersManagement userPermissions={userPermissions} />
        </Box>
    );
}
