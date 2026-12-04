# Snakemake series workflow

The preview operation reports which rules Snakemake would execute. The run operation reads one finite number per line, computes a count and arithmetic mean, and reports the input SHA-256 and number of bytes actually read by the observation rule. All numbers use the unit chosen by the user. The mean retains that unit.

Use the registered Python environment on the selected resource. The reference version is Snakemake 9.27.2. It can be installed in a user-selected virtual environment with `<python> -m pip install snakemake==9.27.2`. The desktop application has no Snakemake installation requirement.

## Resource setup

Register the portable package and select either function and its matching reference case. For a managed SSH resource choose the exact Git commit or a matching installed copy of `series.py`. Select the Python interpreter and include `Snakefile` as a support file alongside the entrypoint. Set the input port `series` to `series.txt` with format `text`. For `series.preview` bind output `plan` to `plan.txt` with format `text`. For `series.run` bind `summary` to `summary.json` with format `json`. The test fixture contains three lines with values 2, 4 and 6. Use the assertions in the case instructions on the actual target.

The parent worker or scheduler allocates one CPU. Snakemake executes both rules with the local executor inside that allocation. Each call stages its input in a fresh working directory, selects the packaged Snakefile, and asks Snakemake for the exact summary target. Preview invokes the real dry-run. Run writes the requested output on success. An existing destination is preserved. Failure details go to the parent run log. After a connection loss look up the original worker attempt and scheduler receipt.

Run both reference cases under the target's normal job isolation. Snakemake 9.27.2 changes cache permissions and output timestamps. AIMatterLab's Landlock and seccomp configuration rejects these metadata operations. Its Bubblewrap backend permits them inside the writable job directory. A resource that cannot enforce workspace isolation fails setup. Review the validation log and use a registered resource with compatible job isolation before activating this example.

To adapt an existing lab workflow, version its Snakefile, entrypoint and supporting files together. Declare the actual data ports and reference outputs, and bind the dependency versions on the chosen target. The serial example delegates scheduling at the parent level. A workflow that submits additional cluster jobs needs its own resource and job identity contract.
