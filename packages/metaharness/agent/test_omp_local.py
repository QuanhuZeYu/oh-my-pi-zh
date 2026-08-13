from __future__ import annotations

import asyncio
import importlib.util
import os
import sys
import types
import unittest
from pathlib import Path
from types import SimpleNamespace


def _stub_module(name: str) -> types.ModuleType:
    module = types.ModuleType(name)
    module.__path__ = []
    sys.modules[name] = module
    return module


def _load_omp_local():
    for name in (
        "harbor",
        "harbor.agents",
        "harbor.agents.installed",
        "harbor.environments",
        "harbor.models",
        "harbor.models.agent",
        "harbor.trial",
    ):
        _stub_module(name)

    installed = _stub_module("harbor.agents.installed.base")
    environments = _stub_module("harbor.environments.base")
    context = _stub_module("harbor.models.agent.context")
    trial = _stub_module("harbor.trial.trial")

    class BaseInstalledAgent:
        pass

    class BaseEnvironment:
        pass

    class AgentContext:
        pass

    class Trial:
        pass

    installed.BaseInstalledAgent = BaseInstalledAgent
    installed.with_prompt_template = lambda fn: fn
    environments.BaseEnvironment = BaseEnvironment
    context.AgentContext = AgentContext
    trial.Trial = Trial

    module_path = Path(__file__).with_name("omp_local.py")
    spec = importlib.util.spec_from_file_location("omp_local_under_test", module_path)
    if spec is None or spec.loader is None:
        raise RuntimeError(f"cannot load {module_path}")
    module = importlib.util.module_from_spec(spec)
    sys.modules[spec.name] = module

    container_dns = os.environ.pop("OMP_BENCH_CONTAINER_DNS", None)
    try:
        spec.loader.exec_module(module)
    finally:
        if container_dns is not None:
            os.environ["OMP_BENCH_CONTAINER_DNS"] = container_dns
    return module


OMP_LOCAL = _load_omp_local()


class RecordingAgent(OMP_LOCAL.OmpLocal):
    def __init__(self, install_mode: str = "source") -> None:
        self._install_mode = install_mode
        self._binary = False
        self._gateway_on = False
        self._models_yaml_path = ""
        self._gateway_providers = ["anthropic"]
        self._gateway_url = "http://gateway.test"
        self._gateway_token = "test-token"
        self._web_search = False
        self.commands: list[str] = []
        self.root_commands: list[str] = []

    async def exec_as_agent(self, environment, *, command: str, **kwargs):
        self.commands.append(command)
        return SimpleNamespace(stdout="/root")

    async def exec_as_root(self, environment, *, command: str, **kwargs):
        self.root_commands.append(command)
        return SimpleNamespace(stdout="")


class OmpLocalIdentityTest(unittest.TestCase):
    def test_generated_config_targets_fork_state_root(self) -> None:
        agent = RecordingAgent()
        asyncio.run(agent._write_models_yaml(object()))
        asyncio.run(agent._write_config(object()))

        commands = "\n".join(agent.commands)
        self.assertIn('$HOME/.omp-zh/agent/models.yml', commands)
        self.assertIn('$HOME/.omp-zh/agent/config.yml', commands)
        self.assertNotIn('$HOME/.omp/agent', commands)

    def test_npm_backed_install_modes_refuse_before_installing(self) -> None:
        for mode in ("local", "published"):
            with self.subTest(mode=mode):
                agent = RecordingAgent(mode)
                with self.assertRaisesRegex(RuntimeError, "fork-owned npm"):
                    asyncio.run(agent.install(object()))
                self.assertEqual(agent.commands, ['printf %s "$HOME"'])
                self.assertEqual(agent.root_commands, [])


if __name__ == "__main__":
    unittest.main()
