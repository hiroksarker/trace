export const Button = ({ children, kind = 'main', ...rest }) => <button className={kind} {...rest}>{children}</button>;
