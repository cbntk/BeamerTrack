# SPDX-License-Identifier: 0BSD
PDFLATEX ?= pdflatex
export SOURCE_DATE_EPOCH ?= 1796342400
export FORCE_SOURCE_DATE := 1
build_dir := ../build/demo
compile = cd $(build_dir) && TEXINPUTS=../../demo/src:../../latex: $(PDFLATEX) -halt-on-error -file-line-error -interaction=nonstopmode -jobname=demo ../../demo/src/main.tex

.PHONY: all clean
all: $(build_dir)/poster.pdf
	cp demo.mp4 $(build_dir)/
	$(compile)
	$(compile)
	cp $(build_dir)/demo.pdf $(build_dir)/demo.btrack .

$(build_dir)/poster.pdf: assets/poster.tex
	mkdir -p $(build_dir)
	cd $(build_dir) && $(PDFLATEX) -halt-on-error -interaction=nonstopmode ../../demo/assets/poster.tex

clean:
	$(RM) -r $(build_dir)
