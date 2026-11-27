/*
 * Room Check — host survey stage and results
 * Copyright (c) 2026 Muhammad Rashid K
 * SPDX-License-Identifier: MIT
 */

import { formatClock, formatVoteCount, pluralize } from "../common.js";

export function createSurveyView({
  elements,
  setView,
  getRoundState,
  getJoinUrl,
  qrImageUrl,
  getNow,
}) {
  const {
    stageEyebrow,
    stageTitle,
    total,
    totalLabel,
    timer,
    questionList,
    footnote,
    backButton,
    finishButton,
    resultsButton,
    resultsStage,
    resultsQuestion,
    resultsIndexLabel,
    resultsTotal,
    resultBars,
    resultsPrev,
    resultsNext,
    qrPanel,
    qrImage,
    url,
  } = elements;

  let surveyResultsIndex = 0;

  function updateSurveyTimer(survey) {
    if (!survey) return;
    if (survey.status === "closed") {
      timer.textContent = "Closed";
      return;
    }
    if (!survey.endsAt) {
      timer.textContent = "Manual";
      return;
    }
    const remaining = Math.max(0, survey.endsAt - getNow());
    timer.textContent = remaining > 0 ? `Closes in ${formatClock(remaining)}` : "Closing…";
  }

  function showSurvey(survey) {
    setView("survey");
    const closed = survey.status === "closed";
    stageEyebrow.textContent = closed ? "Survey closed" : "Live survey";
    stageTitle.textContent = survey.title || "Room Check survey";
    const totalRespondents = survey.counts?.totalRespondents || 0;
    total.textContent = formatVoteCount(totalRespondents);
    totalLabel.textContent = `${pluralize(totalRespondents, "person", "people")} answered`;
    finishButton.hidden = closed;
    resultsButton.hidden = !closed || !survey.results;
    backButton.textContent = closed ? "Back to setup" : "Start over";
    footnote.textContent = closed
      ? "Final response counts. The audience sees the results on /join."
      : "Counts update as people answer. No answer breakdown is shown here.";
    total.closest(".survey-stage")?.classList.toggle("is-closed", closed);
    const stage = total.closest(".survey-stage");
    if (stage) stage.classList.toggle("is-closed", closed);
    qrPanel.hidden = closed;
    const joinUrl = getJoinUrl();
    if (joinUrl) {
      qrImage.src = qrImageUrl(joinUrl);
      url.textContent = joinUrl.replace(/^https?:\/\//, "");
    }
    updateSurveyTimer(survey);

    questionList.replaceChildren();
    survey.questions.forEach((question, index) => {
      const count = survey.counts?.questions?.[question.id] || 0;
      const row = document.createElement("div");
      row.className = "survey-question-row";

      const number = document.createElement("span");
      number.className = "survey-question-number";
      number.textContent = String(index + 1).padStart(2, "0");

      const copy = document.createElement("div");
      copy.className = "survey-question-copy";
      const label = document.createElement("strong");
      label.textContent = question.question;
      const meta = document.createElement("span");
      meta.textContent = `${formatVoteCount(count)} ${pluralize(count, "person", "people")} answered`;
      copy.append(label, meta);
      if (question.customOptions?.length) {
        const custom = document.createElement("span");
        custom.className = "survey-custom-options";
        custom.textContent = `Added: ${question.customOptions.map((option) => option.label).join(", ")}`;
        copy.append(custom);
      }

      const countLabel = document.createElement("strong");
      countLabel.className = "survey-question-count";
      countLabel.textContent = formatVoteCount(count);

      row.append(number, copy, countLabel);
      questionList.append(row);
    });
  }

  function showSurveyResults(index = surveyResultsIndex) {
    const survey = getRoundState()?.survey;
    const results = survey?.results;
    if (!results?.length) {
      if (survey) showSurvey(survey);
      return;
    }
    surveyResultsIndex = Math.min(Math.max(index, 0), results.length - 1);
    const result = results[surveyResultsIndex];
    setView("surveyResults");
    resultsQuestion.textContent = result.question;
    resultsIndexLabel.textContent = `${surveyResultsIndex + 1} / ${results.length}`;
    const respondents = survey.counts?.totalRespondents || 0;
    resultsTotal.textContent = `${formatVoteCount(result.total)} ${pluralize(result.total, "answer")} · ${formatVoteCount(respondents)} ${pluralize(respondents, "person", "people")}`;
    resultsPrev.disabled = surveyResultsIndex === 0;
    resultsNext.disabled = surveyResultsIndex >= results.length - 1;

    resultBars.replaceChildren();
    resultBars.classList.toggle("is-many", result.options.length > 4);
    const ordered = [...result.options].sort((a, b) => b.count - a.count);
    ordered.forEach((option, optionIndex) => {
      const row = document.createElement("div");
      row.className = "host-result";
      row.dataset.color = option.color || "lime";
      row.style.setProperty("--i", String(optionIndex));

      const top = document.createElement("div");
      top.className = "host-result-top";
      const rank = document.createElement("span");
      rank.className = "result-rank";
      rank.textContent = String(optionIndex + 1).padStart(2, "0");
      const label = document.createElement("span");
      label.className = "result-label";
      label.textContent = option.label;
      const percent = document.createElement("span");
      percent.className = "result-percent";
      percent.textContent = `${option.percent}%`;
      const count = document.createElement("span");
      count.className = "result-count";
      count.textContent = `${formatVoteCount(option.count)} ${pluralize(option.count, "vote")}`;
      top.append(rank, label, percent, count);

      const track = document.createElement("div");
      track.className = "host-result-track";
      const fill = document.createElement("span");
      fill.className = "host-result-fill";
      track.append(fill);
      row.append(top, track);
      resultBars.append(row);

      requestAnimationFrame(() => {
        requestAnimationFrame(() => {
          row.style.setProperty("--bar-width", `${option.percent}%`);
        });
      });
    });
  }

  return {
    show: showSurvey,
    showResults: showSurveyResults,
    updateTimer: updateSurveyTimer,
    resetResults: () => {
      surveyResultsIndex = 0;
    },
    previousResult: () => {
      if (surveyResultsIndex > 0) showSurveyResults(surveyResultsIndex - 1);
    },
    nextResult: () => {
      const totalResults = getRoundState()?.survey?.results?.length || 0;
      if (surveyResultsIndex < totalResults - 1) showSurveyResults(surveyResultsIndex + 1);
    },
    currentIndex: () => surveyResultsIndex,
  };
}
