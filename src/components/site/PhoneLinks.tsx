import { Fragment } from 'react';
import { SITE_PHONES, phoneHref } from '@/lib/seo/site';

/**
 * Every business phone number as its own `tel:` link, separated by " / ". Always links, never bare
 * text: iPhone Safari rewrites a plain-text number before hydration (React error #418).
 */
export function PhoneLinks({ className = '' }: { className?: string }) {
  return (
    <>
      {SITE_PHONES.map((phone, i) => (
        <Fragment key={phone}>
          {i > 0 && ' / '}
          <a href={phoneHref(phone)} className={`whitespace-nowrap ${className}`.trim()}>
            {phone}
          </a>
        </Fragment>
      ))}
    </>
  );
}
