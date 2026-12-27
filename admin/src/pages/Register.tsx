// La registrazione è sul sito: la rotta del pannello resta come rimando.
import { siteUrl } from '../components/shell/siteLinks';
import { SiteRedirect } from './Login';

function Register() {
    return <SiteRedirect to={siteUrl('/register')} label="Ti porto alla registrazione del sito." />;
}

export default Register;
