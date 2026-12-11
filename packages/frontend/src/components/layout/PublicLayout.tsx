import React from 'react';
import { AppFooter } from './AppFooter';

/** Layout of the signed-out pages (sign in, register, password and verification): the page, then the shared footer. */
export default function PublicLayout({ children }: { children: React.ReactNode }) {
  return (
    <>
      {children}
      <AppFooter />
    </>
  );
}
