import { buildProfileConfig } from "@shared/profileSections";

import PersonalInfo from "../PersonalInfo";
import Affiliations from "../Affiliations";

export const ProfileConfig = buildProfileConfig("admin", {
    PersonalInfo,
    Affiliations,
});
