/** The page guests open (party mode), on Firebase Hosting. Apart from lib/party.ts, which brings Firebase with it. */
const PAGE = "https://meusapps-513618.web.app/";
/** The party's id goes after the #, which browsers don't send to the server. */
export const partyLink = (id: string) => `${PAGE}#${id}`;
