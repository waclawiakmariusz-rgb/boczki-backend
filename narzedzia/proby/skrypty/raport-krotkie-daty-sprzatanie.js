// narzedzia/proby/skrypty/raport-krotkie-daty-sprzatanie.js — sprzątanie po próbie „krótkie daty” (ticket #38): to samo co zasiew z --sprzataj.
'use strict';
process.argv.push('--sprzataj');
require('./raport-krotkie-daty-zasiew.js');
