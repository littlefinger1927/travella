/** Off where the site has no way to send mail yet. Anything but "off" means on. */
export const emailSignIn = process.env.NEXT_PUBLIC_EMAIL_SIGN_IN !== "off";
