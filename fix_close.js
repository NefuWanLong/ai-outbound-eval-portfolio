const fs = require('fs');
let code = fs.readFileSync('app/analytics/page.tsx', 'utf-8');

code = code.replace(
  `              <Trash2 className="h-3 w-3 shrink-0" />{deleting ? '删除中' : '删除'}
            </button>
        </div>
      </div>
      {collapsed ? null : view === 'case' ? (`,
  `              <Trash2 className="h-3 w-3 shrink-0" />{deleting ? '删除中' : '删除'}
            </button>
          </div>
        </div>
      </div>
      {collapsed ? null : view === 'case' ? (`
);

fs.writeFileSync('app/analytics/page.tsx', code);
