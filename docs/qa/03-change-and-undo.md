# Assistant Test 3: Change the model, then undo

Use a disposable candidate build and a fresh copy of the built-in **Small retail model**. Do not use the active demo launcher, a hosted provider or client data. Set up an approved local model on the candidate only. Stay on **Logical → Main** and turn Undo on in Options.

1. Open **Help → Ask AI Assistant**. Check there is no mode picker. Ask `What tables are in the model?` and press Enter. Check that the summary says **You are asking a question. Your model will not change.**, then choose **Send**. Check the answer and confirm the diagram is unchanged.
2. Type `Delete one of the tables` and press Enter. Expect an answer, not a choice of modes or a proposal. Check the diagram is unchanged.
3. Type `Add an attribute called Unit Price to Order Line, with data type NUMERIC(10,2).` Press Enter. Check the summary says **You are asking for changes. You review them before anything changes.** Choose **Send**. The review should list Unit Price on Order Line, but the diagram must not change. Choose **Reject** and confirm Unit Price is absent. Request it again, choose **Accept all (one undo step)** and close the Assistant. Check Unit Price appears. Press **Ctrl+Z** once and check it is gone.
4. Reopen the Assistant. Type `Add an entity called Product with Product Identifier as the primary key and a Product Name. Connect it to Order Line, so one product can be on many order lines.` Press Enter. Review and accept only the requested changes. Check Product, its relationship to Order Line and **Product Identifier (FK)** on Order Line. Close the Assistant and undo once. All three should disappear; internal numbering counters can stay advanced.
5. Reopen the Assistant. Type `Delete the entity Ledger.` Press Enter. Check that the Assistant refuses the protected deletion and Ledger is still in the diagram.

If an edit review is missing or wrong, do not accept or resend. Record the step, message and elapsed time. For the automated consent and lifecycle check with a loopback fake, run `AI_SHOTS=/path/to/private/evidence xvfb-run -a node test/e2e.js 'ai chat: change model review'`. Keep screenshots and results private.
