"""e2e_write_state.py in WebKit. A file of its own, so that each browser has the whole time limit to itself."""
import os, runpy
os.environ['D2_WRITE_STATE'] = 'webkit'
runpy.run_path(os.path.join(os.path.dirname(os.path.abspath(__file__)), 'e2e_write_state.py'), run_name='__main__')
