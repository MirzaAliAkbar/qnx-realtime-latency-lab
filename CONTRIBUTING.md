# CONTRIBUTING.md

Thank you for your interest in contributing to the QNX Real-Time Latency Lab! This project was built for the QNX Global Hackathon 2026 and welcomes contributions.

## 🎯 Ways to Contribute

- **Bug Reports**: Found an issue? Open a GitHub Issue with reproduction steps
- **Feature Requests**: Have an idea for a new measurement or dashboard feature?
- **Code Contributions**: Fix bugs, add measurements, improve dashboard
- **Documentation**: Improve codelab, README, or inline comments
- **Testing**: Run on different hardware/QEMU configs and report results

## 🛠 Development Setup

```bash
# 1. Fork and clone
git clone https://github.com/yourfork/qnx-realtime-latency-lab
cd qnx-realtime-latency-lab

# 2. Install QNX SDP 8.0
source /opt/qnx/8.0/qnxsdp-env.sh

# 3. Install host dependencies
cd dashboard && npm install
cd ../host && npm install

# 4. Build
./scripts/build_all.sh

# 5. Run tests
make test
```

## 📋 Pull Request Process

1. **Create an issue** describing the change (or pick an existing issue)
2. **Fork** the repository and create a feature branch
3. **Make your changes** following the coding standards below
4. **Test thoroughly** - run `make test` and `./scripts/measure_latency.sh`
5. **Submit PR** with clear description and reference to issue

## 🎨 Coding Standards

### C Code (QNX Target)

- **Standard**: C11 (`-std=c11`)
- **Warnings**: `-Wall -Wextra -Wpedantic -Werror`
- **Style**: QNX coding conventions (4-space indent, braces on same line)
- **Memory**: No leaks, use `calloc`/`free`, check all allocations
- **Thread Safety**: Document locking requirements, prefer lock-free where possible

```c
/* Good: Clear function with error handling */
int my_function(param_t *param, int *out_result) {
    if (!param || !out_result) return EINVAL;
    
    int rc = do_work(param);
    if (rc != EOK) return rc;
    
    *out_result = compute_result();
    return EOK;
}
```

### TypeScript/React (Dashboard)

- **Strict TypeScript**: `noUnusedLocals`, `noUnusedParameters`, `strict: true`
- **Components**: Functional with hooks, proper prop types
- **State**: Use `useState`/`useReducer`, avoid prop drilling
- **Styling**: Tailwind CSS, responsive design

```tsx
// Good: Typed component with proper hooks
interface LatencyChartProps {
  title: string;
  stats: LatencyStats;
  color: string;
}

export function LatencyChart({ title, stats, color }: LatencyChartProps) {
  const [history, setHistory] = useState<DataPoint[]>([]);
  
  useEffect(() => {
    // Update history from WebSocket
  }, [stats]);
  
  return <ResponsiveContainer>...</ResponsiveContainer>;
}
```

### Commit Messages

Follow [Conventional Commits](https://www.conventionalcommits.org/):

```
type(scope): short description

Longer description if needed.

Fixes #123
```

Types: `feat`, `fix`, `docs`, `style`, `refactor`, `test`, `chore`, `perf`

Examples:
```
feat(dashboard): add APS bankruptcy alert animation
fix(resmgr): handle devctl GET_STATS for inactive measurement
docs(codelab): fix typo in step 3 timing section
perf(ringbuffer): reduce cache line padding from 128 to 64 bytes
```

## 🧪 Testing Requirements

All PRs must pass:

1. **Build**: `make CONFIG=release` succeeds
2. **Unit Tests**: `make test` passes on QNX target
3. **Measurement**: `./scripts/measure_latency.sh --duration 10` completes
4. **Dashboard**: `npm run build` in `dashboard/` succeeds
5. **Linting**: No ESLint/TypeScript errors

## 📝 Documentation Updates

When adding features, update:
- `README.md` - Feature list, architecture diagram
- `codelab/` - If adding new measurement type
- `ARCHITECTURE.md` - Component map
- Inline comments for complex QNX APIs

## 🔒 Security

- No secrets in code (API keys, passwords)
- QNX resource manager runs with minimal privileges
- WebSocket proxy validates message types
- Report security issues privately via GitHub Security Advisory

## 🏷️ Release Process

1. Update version in `package.json` files
2. Update `CHANGELOG.md`
3. Tag release: `git tag v1.0.0`
4. GitHub Actions builds and publishes artifacts

## 🤝 Code of Conduct

This project follows the [Contributor Covenant](https://www.contributor-covenant.org/version/2/1/code_of_conduct/). Be respectful, inclusive, and professional.

## 📞 Questions?

- Open a GitHub Issue for technical questions
- Start a GitHub Discussion for design questions
- Join QNX Community forums for QNX-specific help

---

*Thank you for contributing to deterministic real-time systems on QNX!*