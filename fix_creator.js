const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

const oldCreator = `<UserRound className="h-3.5 w-3.5 shrink-0" />
            {creators.join('、')}
          </span>`;
const newCreator = `<UserRound className="h-3.5 w-3.5 shrink-0" />
            <span className="truncate max-w-[120px] lg:max-w-[200px]">
              {creators.join('、')}
            </span>
          </span>`;

code = code.replace(oldCreator, newCreator);
fs.writeFileSync('app/analytics/page.tsx', code);
