import type React from 'react';
import '../account.css';

export interface SidebarItem {
    id: string;
    label: string;
    icon?: React.ReactNode;
    show?: boolean;
}

interface AppSidebarProps {
    title?: string;
    items: SidebarItem[];
    activeItem: string;
    onItemChange: (itemId: string) => void;
    /** voci che portano fuori dal profilo (es. "Pannello staff") */
    links?: { label: string; href: string }[];
}

/**
 * Navigazione del profilo: tab orizzontali scorrevoli sul telefono,
 * colonna laterale da 768px in su (tutto in account.css).
 */
function AppSidebar({ title, items, activeItem, onItemChange, links = [] }: AppSidebarProps) {
    const visibleItems = items.filter((item) => item.show !== false);
    return (
        <nav className="acc-nav" aria-label={title ?? 'Sezioni del profilo'}>
            {title && <p className="acc-nav__title">{title}</p>}
            <ul className="acc-nav__list">
                {visibleItems.map((item) => (
                    <li key={item.id}>
                        <button type="button" className="acc-nav__item"
                            aria-current={activeItem === item.id ? 'page' : undefined}
                            onClick={() => onItemChange(item.id)}>
                            {item.label}
                        </button>
                    </li>
                ))}
                {links.map((l) => (
                    <li key={l.href}>
                        <a className="acc-nav__item acc-nav__link" href={l.href}>{l.label}</a>
                    </li>
                ))}
            </ul>
        </nav>
    );
}

export default AppSidebar;
