import { useId } from 'react';
import type { InputHTMLAttributes, TextareaHTMLAttributes } from 'react';
import '../../account.css';

type Common = { label: string; hint?: string; error?: string };
type InputProps = Common & InputHTMLAttributes<HTMLInputElement> & { multiline?: false };
type AreaProps = Common & TextareaHTMLAttributes<HTMLTextAreaElement> & { multiline: true };

/** Campo delle pagine account: etichetta sopra, campo alto 52px, aiuto o errore sotto. */
export default function Field(props: InputProps | AreaProps) {
    const { label, hint, error, multiline, id: idProp, className, ...rest } = props;
    const autoId = useId();
    const id = idProp ?? autoId;
    const noteId = `${id}-nota`;
    const described = error || hint ? noteId : undefined;
    const common = {
        id,
        className: `acc-field__input ${className ?? ''}`.trim(),
        'aria-invalid': error ? true : undefined,
        'aria-describedby': described,
    };
    return (
        <div className={`acc-field${error ? ' acc-field--error' : ''}`}>
            <label className="acc-field__label" htmlFor={id}>{label}</label>
            {multiline
                ? <textarea {...common} {...(rest as TextareaHTMLAttributes<HTMLTextAreaElement>)} />
                : <input {...common} {...(rest as InputHTMLAttributes<HTMLInputElement>)} />}
            {error
                ? <span className="acc-field__error" id={noteId}>{error}</span>
                : hint && <span className="acc-field__hint" id={noteId}>{hint}</span>}
        </div>
    );
}
