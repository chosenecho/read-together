# 本仓测试工具

这些工具只安装和测试当前 `read-together` 仓库，不从其他仓库读取配置或代码。

```powershell
npm run check
npm test
python -B testkit/tt.py contract
python -B testkit/tt.py test --level L3 --case P01
```

`contract` 将本仓打成包后安装到隔离的 DSH 环境。`test` 使用临时工作区、模拟模型和 Playwright 运行 `tests/scenarios`。`L4` 改接 `env.toml` 中的模型网关，用于真实模型验收。

首次运行会准备 Python 依赖：

```powershell
python -m pip install -r testkit/requirements.txt
python -m playwright install chromium
```

Node 和 DSH 固定版本缓存在 `%LOCALAPPDATA%/read-together-testkit`。可用 `TT_RUNTIME_CACHE` 指向其他缓存目录。
